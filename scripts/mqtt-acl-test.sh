#!/bin/sh
# Check the embedded broker's default ACL on a running container (host
# networking): anonymous clients can read every service topic but not $SYS/#,
# and can't publish; the internal service account can publish; the display's
# account (fsp-display) can publish only its own status, info requests and
# the Nextion pass-through (mmdvm-host/display-in); the internal account
# reads the broker's own log ($SYS/broker/log/+, #28).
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

# The clients run as the image's mosquitto user: as root its entrypoint tries to
# chown its data directory, which fails noisily without capabilities.
run_client() {
	"$engine" run --rm --network host --user 1883:1883 \
		--cap-drop=ALL --security-opt=no-new-privileges:true \
		"$clients" "$@"
}

# pub_as <user> <password> <topic> [mosquitto_pub args...]. The password
# goes over stdin instead of container argv so it does not appear in host
# process lists or container metadata.
pub_as() {
	user=$1
	pass=$2
	topic=$3
	shift 3
	# shellcheck disable=SC2016 # variables expand inside the container's sh
	printf '%s\n' "$pass" | "$engine" run -i --rm --network host --user 1883:1883 \
		--cap-drop=ALL --security-opt=no-new-privileges:true \
		"$clients" sh -eu -c '
			IFS= read -r pw
			port=$1
			topic=$2
			user=$3
			shift 3
			exec mosquitto_pub -V 5 -q 1 -h 127.0.0.1 -p "$port" -t "$topic" -u "$user" -P "$pw" "$@"
		' -- "$port" "$topic" "$user" "$@"
}

internal_pub() {
	pub_as fsp-internal "$secret" "$@"
}

# internal_sub <topic> [mosquitto_sub args...]: read as the internal
# account, the password over stdin as in pub_as.
internal_sub() {
	topic=$1
	shift
	# shellcheck disable=SC2016 # variables expand inside the container's sh
	printf '%s\n' "$secret" | "$engine" run -i --rm --network host --user 1883:1883 \
		--cap-drop=ALL --security-opt=no-new-privileges:true \
		"$clients" sh -eu -c '
			IFS= read -r pw
			port=$1
			topic=$2
			shift 2
			exec mosquitto_sub -V 5 -h 127.0.0.1 -p "$port" -t "$topic" -u fsp-internal -P "$pw" "$@"
		' -- "$port" "$topic" "$@"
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

for probe in 'smoke/json {"smoke":true}' 'mmdvm-host/log probe-log'; do
	topic=${probe%% *}
	want=${probe#* }
	got=$(run_client mosquitto_sub -V 5 \
		-h 127.0.0.1 -p "$port" -t "$topic" -C 1 -W 10) ||
		fail "anonymous subscribe to ${topic} failed"
	[ "$got" = "$want" ] ||
		fail "anonymous subscriber on ${topic} got '$got', expected '$want'"
	echo "ok: anonymous clients can read ${topic}"
done

# shellcheck disable=SC2016 # $SYS/# is a literal MQTT topic filter
got=$(run_client mosquitto_sub -V 5 \
	-h 127.0.0.1 -p "$port" -t '$SYS/#' -C 1 -W 2 2>/dev/null || true)
[ -z "$got" ] || fail "anonymous read on \$SYS/# was not refused (got: $got)"
echo "ok: anonymous read on \$SYS/# refused"

# The broker's own log goes to $SYS/broker/log/<level> (log_dest topic), for
# FerroSpot's Logs page (#28): the internal account reads it. A new
# connection while it listens is a notice line.
log_out=$(mktemp)
# shellcheck disable=SC2016 # a literal MQTT topic filter
internal_sub '$SYS/broker/log/+' -C 1 -W 15 >"$log_out" 2>&1 &
log_pid=$!
sleep 3
run_client mosquitto_pub -V 5 -h 127.0.0.1 -p "$port" -t smoke/json -m probe >/dev/null 2>&1 || true
wait "$log_pid" || true
got=$(cat "$log_out")
rm -f "$log_out"
[ -n "$got" ] || fail "internal account read nothing on \$SYS/broker/log/+"
echo "ok: internal account reads the broker's log ($got)"

# The display's account: its own status, info requests (decision 28) and the
# Nextion pass-through to the modem (decision 43) only.
display_secret=$("$engine" exec "$name" cat /data/secrets/mqtt-display.pass)
for topic in mmdvm-display/json mmdvm-info/command mmdvm-host/display-in; do
	out=$(pub_as fsp-display "$display_secret" "$topic" -m probe 2>&1) ||
		fail "display account could not publish to ${topic}: $out"
	! echo "$out" | grep -qi 'not authori' ||
		fail "display account publish to ${topic} was refused: $out"
	echo "ok: display account can publish to ${topic}"
done
for topic in mmdvm-host/command mmdvm-host/qso-info dmr-gateway/dynamic mmdvm-host/json; do
	out=$(pub_as fsp-display "$display_secret" "$topic" -m probe 2>&1 || true)
	echo "$out" | grep -qi 'not authori' ||
		fail "display account publish to ${topic} was not refused: $out"
	echo "ok: display account publish to ${topic} refused"
done
