#!/bin/sh
# Measure a built image against the resource budgets in
# docs/resource-budgets.toml (NFR-1, issue #93): memory, idle CPU, SD-card
# writes and a load phase, with the simulator driving DMR and YSF traffic.
# Prints a table and exits 1 naming every budget that was exceeded.
#
# Usage: scripts/resource-check.sh <image> [port]
# Env:
#   ENGINE=docker|podman   container engine (default: docker if present)
#   BUDGETS=<file>         budget file (default: docs/resource-budgets.toml)
#   SOAK=1                 soak run: steady traffic for SOAK_SECONDS (default
#                          1800) with two SSE clients attached, then a check
#                          that memory stayed flat (leak detection)
#   IDLE_SECONDS, STEADY_SECONDS   override the phase lengths
#   LIMIT_MEMORY, LIMIT_CPUS, LIMIT_PIDS   override the container limits
#
# Every number is measured on the machine that runs this, not on a Pi
# (NFR-10). The container runs hardened like compose.example.yaml, with host
# networking on non-default ports, as scripts/smoke-test.sh does.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=/dev/null # lib/resource-lib.sh, checked on its own
. "$here/lib/resource-lib.sh"
# shellcheck source=/dev/null # lib/fsp-auth.sh, checked on its own
. "$here/lib/fsp-auth.sh"
# The session cookie, in the client container that runs curl (#10).
jar=/tmp/fsp-session

[ $# -ge 1 ] || {
	echo "usage: $0 <image> [port]" >&2
	exit 2
}
image=$1
port=${2:-18090}
mqtt_port=${MQTT_PORT:-18831}
budgets=${BUDGETS:-$here/../docs/resource-budgets.toml}
engine=${ENGINE:-$(command -v docker >/dev/null 2>&1 && echo docker || echo podman)}
name="fsp-res-$$"
api="http://127.0.0.1:${port}"
work=$(mktemp -d)
# HTTP clients run in their own container on the host network: outside the
# measured cgroup, and reachable on Docker Desktop too, where the host's
# loopback is not the container's.
client="$name-client"
client_image=${CLIENT_IMAGE:-docker.io/curlimages/curl:8.24.0@sha256:7e4453d5b75226300a567e6b7b865d8c0da503d1550bbf5cd57849d69c8d9d4c}

b() {
	conf_get "$budgets" "$1" || {
		echo "missing key '$1' in $budgets" >&2
		exit 2
	}
}

soak=${SOAK:-0}
idle_s=${IDLE_SECONDS:-$(b idle_seconds)}
if [ "$soak" = 1 ]; then
	steady_s=${SOAK_SECONDS:-1800}
	sample_every=30
else
	steady_s=${STEADY_SECONDS:-$(b steady_seconds)}
	sample_every=10
fi
limit_memory=${LIMIT_MEMORY:-$(b limit_memory)}
limit_cpus=${LIMIT_CPUS:-$(b limit_cpus)}
limit_pids=${LIMIT_PIDS:-$(b limit_pids)}

case $engine in
*podman*) run_owner=U ;;
*) run_owner=uid=1000,gid=1000 ;;
esac

stop_clients() {
	"$engine" exec "$client" sh -c 'pkill -f status/stream; rm -f /tmp/sse.*' >/dev/null 2>&1 || true
}

cleanup() {
	"$engine" rm -f "$name" "$client" >/dev/null 2>&1 || true
	"$engine" volume rm -f "$name-config" "$name-data" >/dev/null 2>&1 || true
	rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

fail() {
	echo "FAIL: $*" >&2
	"$engine" logs "$name" 2>&1 | tail -40 >&2 || true
	exit 1
}

ex() { "$engine" exec "$name" "$@"; }
hc() { "$engine" exec -i "$client" curl "$@"; }
cg() { ex cat "/sys/fs/cgroup/$1"; }

# rows: label|measured|budget|status, printed at the end.
: >"$work/rows"
: >"$work/over"
# row <label> <measured> <budget> <unit>
row() {
	if [ "$3" = none ]; then
		st=info
	elif within "$2" "$3"; then
		st=ok
	else
		st=OVER
		echo "$1: $2 $4 exceeds the budget of $3 $4" >>"$work/over"
	fi
	if [ "$3" = none ]; then
		printf '%s|%s %s|-|%s\n' "$1" "$2" "$4" "$st" >>"$work/rows"
	else
		printf '%s|%s %s|%s %s|%s\n' "$1" "$2" "$4" "$3" "$4" "$st" >>"$work/rows"
	fi
}

wait_until() { # <seconds> <what> <command...>
	t=$1
	what=$2
	shift 2
	i=0
	until "$@" >/dev/null 2>&1; do
		i=$((i + 1))
		[ "$i" -lt "$t" ] || fail "$what after ${t} s"
		sleep 1
	done
}

has_traffic() { hc -fsS -b "$jar" "$api/api/v1/status" | grep -q '"last_heard":\[{'; }

services_stable() {
	for svc in mosquitto ferrospot mmdvm-host dmrgateway ysfgateway mmdvm-display m17-gateway; do
		st=$(ex /command/s6-svstat -o up,updownfor "/run/service/${svc}") || return 1
		# shellcheck disable=SC2086 # split "up updownfor" into $1 $2
		set -- $st
		[ "$1" = true ] && [ "$2" -ge 3 ] || return 1
	done
}

pid_of() {
	# shellcheck disable=SC2016 # expands inside the container
	ex sh -c 'for p in /proc/[0-9]*; do
		[ "$(cat "$p/comm" 2>/dev/null)" = "$1" ] && echo "${p#/proc/}"
	done; true' _ "$1" | head -n 1
}

# sample <pid>: one line `<memory.current bytes> <ferrospot VmRSS kB>`, one exec.
sample() {
	# shellcheck disable=SC2016 # expands inside the container
	ex sh -c 'printf "%s %s\n" "$(cat /sys/fs/cgroup/memory.current)" \
		"$(awk "\$1 == \"VmRSS:\" { print \$2 }" "/proc/$1/status")"' _ "$1"
}

# sse_clients <count> <seconds>: start SSE clients in the client container;
# each writes its HTTP status to /tmp/sse.<n> there when it ends.
sse_clients() {
	# shellcheck disable=SC2016 # expands inside the client container
	"$engine" exec -d "$client" sh -c 'n=0
		while [ "$n" -lt "$1" ]; do
			n=$((n + 1))
			curl -sN -b "$4" --max-time "$2" -o /dev/null -w "%{http_code}" "$3" >"/tmp/sse.$n" 2>/dev/null &
		done
		wait' _ "$1" "$2" "$api/api/v1/status/stream" "$jar"
}

# sse_ok <count> <timeout>: wait for every client to finish, print how many got 200.
sse_ok() {
	i=0
	while [ "$i" -lt "$2" ]; do
		# shellcheck disable=SC2016 # expands inside the client container
		done_n=$("$engine" exec "$client" sh -c 'for f in /tmp/sse.*; do [ -s "$f" ] && echo; done | wc -l')
		[ "$done_n" -ge "$1" ] && break
		i=$((i + 1))
		sleep 1
	done
	# shellcheck disable=SC2016 # expands inside the client container
	"$engine" exec "$client" sh -c 'for f in /tmp/sse.*; do cat "$f"; echo; done' | grep -c '^200$' || true
}

cpu_usec() {
	cg cpu.stat >"$work/cpu.stat"
	kv_get "$work/cpu.stat" usage_usec
}

# proc_ticks: `<pid> (<comm>) <utime + stime>` for every process, in clock ticks.
proc_ticks() {
	# shellcheck disable=SC2016 # expands inside the container
	ex sh -c 'cat /proc/[0-9]*/stat 2>/dev/null | awk "{ print \$1, \$2, \$14 + \$15 }"'
}

put_config() { # <file>: PUT it, print the response body; fail unless applied
	hc -sS -b "$jar" -H "X-CSRF-Token: $csrf" -w '\n%{http_code}' -X PUT -H 'Content-Type: application/toml' \
		--data-binary @- "$api/api/v1/config" <"$1" >"$work/put.raw" || true
	code=$(tail -n 1 "$work/put.raw")
	sed '$d' "$work/put.raw" >"$work/put.out"
	if [ "$code" != 200 ] || ! grep -q '"applied":true' "$work/put.out"; then
		fail "PUT /api/v1/config returned HTTP $code: $(head -c 300 "$work/put.out")"
	fi
}

# --- Start -------------------------------------------------------------------

"$engine" run -d --name "$client" --network host --entrypoint sleep "$client_image" infinity >/dev/null
"$engine" volume create "$name-config" >/dev/null
"$engine" volume create "$name-data" >/dev/null
# Writable copy of the null-modem config, so the load phase can apply changes.
"$engine" run --rm --entrypoint cp -v "$name-config:/config" "$image" \
	/usr/share/ferrospot/examples/simulator.toml /config/ferrospot.toml

"$engine" run -d --name "$name" --network host \
	--cap-drop=ALL \
	--security-opt=no-new-privileges:true \
	--read-only \
	-e S6_READ_ONLY_ROOT=1 \
	--tmpfs "/run:rw,exec,nosuid,nodev,size=64m,${run_owner}" \
	--tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777 \
	--memory "$limit_memory" --memory-swap "$limit_memory" \
	--cpus "$limit_cpus" --pids-limit "$limit_pids" \
	-v "$name-config:/config" -v "$name-data:/data" \
	-e FSP_LISTEN="127.0.0.1:${port}" -e FSP_MQTT_PORT="$mqtt_port" \
	-e FSP_SIMULATOR=1 -e FSP_CONFIG=/config/ferrospot.toml \
	"$image" >/dev/null

wait_until 45 "API did not answer" hc -fsS "$api/api/v1/health"
# First-run setup, as a person does it: the code from the log, then sign in.
csrf=$(FSP_CURL=hc fsp_sign_in "$engine" "$name" "$api" "$jar") || fail "first-run admin setup"
wait_until 60 "no simulated calls in /api/v1/status" has_traffic
wait_until 30 "services not stable" services_stable
fsp_pid=$(pid_of ferrospot)
[ -n "$fsp_pid" ] || fail "no ferrospot process"
echo "ok: started (limits: memory $limit_memory, cpus $limit_cpus, pids $limit_pids)"

# --- Headless at runtime: nothing has or holds a terminal --------------------

# shellcheck disable=SC2016 # expands inside the container
ex sh -c 'for p in /proc/[0-9]*; do
	pid=${p#/proc/}
	awk "{ print \"proc\", \$1, \$7, \$2 }" "$p/stat" 2>/dev/null || continue
	for fd in "$p"/fd/*; do
		t=$(readlink "$fd" 2>/dev/null) && echo "fd $pid $t"
	done
done; true' >"$work/procs"
proc_tty_offenders "$work/procs" >"$work/tty"
if [ -s "$work/tty" ]; then
	row "Processes with a terminal" "$(wc -l <"$work/tty" | tr -d ' ')" 0 ""
	sed 's/^/    /' "$work/tty" >>"$work/over"
else
	row "Processes with a terminal" 0 0 ""
fi

# --- Idle: simulator stopped -------------------------------------------------

ex /command/s6-svc -d /run/service/ferrospot-sim
sleep 10
echo "idle: ${idle_s} s"
proc_ticks >"$work/ticks0"
u0=$(cpu_usec)
sleep "$idle_s"
u1=$(cpu_usec)
proc_ticks >"$work/ticks1"
hz=$(ex getconf CLK_TCK)
idle_cpu=$(cpu_percent $((u1 - u0)) "$idle_s")
row "Idle CPU, container" "$idle_cpu" "$(b idle_cpu_percent)" "% core"
# Who uses it: per program, from /proc/<pid>/stat (tick resolution).
cpu_by_process "$work/ticks0" "$work/ticks1" "$hz" "$idle_s" >"$work/idle.procs"
while read -r comm pct; do
	row "Idle CPU, $comm" "$pct" none "% core"
done <"$work/idle.procs"
sample "$fsp_pid" >"$work/idle.sample"
read -r idle_mem idle_rss <"$work/idle.sample"
# Shared library and binary pages already in the page cache may be charged to
# another cgroup, so memory.current can read lower than the processes' RSS.
# shellcheck disable=SC2016 # expands inside the container
rss_sum=$(ex sh -c 'cat /proc/[0-9]*/status 2>/dev/null' | awk '$1 == "VmRSS:" { s += $2 } END { printf "%.1f\n", s / 1024 }')

# --- Steady: simulated traffic -----------------------------------------------

ex /command/s6-svc -u /run/service/ferrospot-sim
sleep 5
ex touch /tmp/fsp-res-mark
cg io.stat >"$work/io0" 2>/dev/null || : >"$work/io0"
if [ "$soak" = 1 ]; then
	sse_clients 2 $((steady_s + 30))
fi
echo "steady: ${steady_s} s (sample every ${sample_every} s)"
u0=$(cpu_usec)
: >"$work/steady"
elapsed=0
while [ "$elapsed" -lt "$steady_s" ]; do
	sleep "$sample_every"
	elapsed=$((elapsed + sample_every))
	sample "$fsp_pid" >>"$work/steady"
done
u1=$(cpu_usec)
cg io.stat >"$work/io1" 2>/dev/null || : >"$work/io1"
stop_clients
steady_cpu=$(cpu_percent $((u1 - u0)) "$elapsed")
awk '{ print $1 }' "$work/steady" >"$work/mem"
awk '{ print $2 }' "$work/steady" >"$work/rss"
steady_mem=$(max_of "$work/mem")
steady_rss=$(max_of "$work/rss")
# shellcheck disable=SC2016 # expands inside the container
written=$(ex sh -c 'find /data /config -xdev -type f -newer /tmp/fsp-res-mark -printf "%s\n" 2>/dev/null |
	awk "{ s += \$1 } END { printf \"%.0f\n\", s }"')
io_written=$(($(io_write_bytes "$work/io1") - $(io_write_bytes "$work/io0")))
writes_10=$(scale "$written" "$elapsed" 600)
row "Memory, idle" "$(mib "$idle_mem")" none MiB
row "RSS of all processes, idle (sum)" "$rss_sum" none MiB
row "Memory, steady (max)" "$(mib "$steady_mem")" "$(b memory_steady_mib)" MiB
row "ferrospot RSS, idle" "$(awk -v k="$idle_rss" 'BEGIN { printf "%.1f\n", k / 1024 }')" none MiB
row "ferrospot RSS, steady (max)" "$(awk -v k="$steady_rss" 'BEGIN { printf "%.1f\n", k / 1024 }')" \
	"$(b ferrospot_rss_mib)" MiB
row "Steady CPU, container (incl. simulator)" "$steady_cpu" "$(b steady_cpu_percent)" "% core"
row "Writes to /data + /config per 10 min" "$(kib "$writes_10")" "$(b writes_per_10min_kib)" KiB
row "Block writes, whole container (io.stat)" "$(kib "$io_written")" none KiB

if [ "$soak" = 1 ]; then
	# Skip the first 2 minutes: caches and buffers fill up there.
	growth=$(leak_growth "$work/mem" $((120 / sample_every))) || fail "too few soak samples"
	row "Soak memory growth" "$(mib "$growth")" "$(b soak_growth_mib)" MiB
	echo "soak samples (memory.current bytes, ferrospot VmRSS kB), every ${sample_every} s:"
	sed 's/^/    /' "$work/steady"
fi

# --- Load: SSE clients, an apply that restarts services, a big PUT -----------

if [ "$soak" != 1 ]; then
	clients=$(b load_sse_clients)
	echo "load: ${clients} SSE clients, 6 sign-ins, config apply, $(b load_put_kib) KiB PUT"
	sse_clients "$clients" 25
	sleep 3
	# Sign-ins (#7): each one checks the password with Argon2id, a 19 MiB
	# block that must go back to the system afterwards, not stay in a malloc
	# arena (rootfs ferrospot/run). One hash runs at a time.
	i=0
	while [ "$i" -lt 6 ]; do
		FSP_CURL=hc fsp_sign_in "$engine" "$name" "$api" "/tmp/fsp-login.$i" >/dev/null || fail "sign-in $i"
		i=$((i + 1))
	done
	sample "$fsp_pid" >"$work/login.sample"
	read -r _ login_rss <"$work/login.sample"
	row "ferrospot RSS, after 6 sign-ins" "$(awk -v k="$login_rss" 'BEGIN { printf "%.1f\n", k / 1024 }')" \
		"$(b ferrospot_rss_mib)" MiB
	ex cat /config/ferrospot.toml >"$work/cfg.toml"
	sed 's/^color_code = 1$/color_code = 2/' "$work/cfg.toml" >"$work/apply.toml"
	cmp -s "$work/cfg.toml" "$work/apply.toml" && fail "could not change color_code in the config"
	put_config "$work/apply.toml"
	grep -q '"restarted":\["' "$work/put.out" || fail "apply restarted nothing: $(cat "$work/put.out")"
	echo "ok: apply restarted $(sed 's/.*"restarted":\[\([^]]*\)\].*/\1/' "$work/put.out")"
	# Same config padded with comments to the PUT size.
	cp "$work/apply.toml" "$work/big.toml"
	target=$(($(b load_put_kib) * 1024))
	pad="# padding for the resource check's large PUT ......................................."
	while [ "$(wc -c <"$work/big.toml")" -lt "$target" ]; do
		printf '%s\n' "$pad" "$pad" "$pad" "$pad" "$pad" "$pad" "$pad" "$pad" >>"$work/big.toml"
	done
	# The loop overshoots by up to 8 lines; the API refuses bodies over its
	# 128 KiB limit (#73), so cut the padding back to exactly the target size.
	# Only comment lines are cut, and a comment may end without a newline.
	head -c "$target" "$work/big.toml" >"$work/big.cut" && mv "$work/big.cut" "$work/big.toml"
	put_config "$work/big.toml"
	echo "ok: $(($(wc -c <"$work/big.toml") / 1024)) KiB PUT applied"
	: >"$work/load"
	i=0
	while [ "$i" -lt 8 ]; do
		sample "$fsp_pid" >>"$work/load" || true
		sleep 2
		i=$((i + 1))
	done
	ok_clients=$(sse_ok "$clients" 60)
	[ "$ok_clients" -eq "$clients" ] ||
		fail "only ${ok_clients} of ${clients} SSE clients got HTTP 200"
	echo "ok: ${clients} SSE clients streamed"
	wait_until 30 "services not stable after the apply" services_stable
	hc -fsS "$api/api/v1/health" >/dev/null || fail "API down after the load phase"
	fsp_pid_after=$(pid_of ferrospot)
	[ "$fsp_pid_after" = "$fsp_pid" ] || fail "ferrospot restarted during the load phase"
	load_rss=$(awk '{ print $2 }' "$work/load" | sort -n | tail -n 1)
	row "ferrospot RSS, load (max)" "$(awk -v k="$load_rss" 'BEGIN { printf "%.1f\n", k / 1024 }')" \
		"$(b ferrospot_rss_mib)" MiB
fi

peak=$(cg memory.peak 2>/dev/null) || peak=$(max_of "$work/mem")
row "Memory, peak (memory.peak)" "$(mib "$peak")" "$(b memory_peak_mib)" MiB
events=$(cg memory.events 2>/dev/null || true)
oom=$(printf '%s\n' "$events" | awk '$1 == "oom_kill" { print $2 }')
row "OOM kills" "${oom:-0}" 0 ""

# --- Report ------------------------------------------------------------------

arch=$("$engine" image inspect -f '{{.Architecture}}' "$image" 2>/dev/null || echo unknown)
{
	echo "### Resource check: $image ($arch)"
	echo
	echo "Measured on $(uname -sm), $(getconf _NPROCESSORS_ONLN 2>/dev/null || echo '?') CPUs," \
		"engine $engine; limits: memory $limit_memory, cpus $limit_cpus, pids $limit_pids." \
		"Measured in CI or on a workstation, untested on a Pi (NFR-10)."
	echo
	echo "| Measure | Measured | Budget | Result |"
	echo "|---|---|---|---|"
	awk -F'|' '{ printf "| %s | %s | %s | %s |\n", $1, $2, $3, $4 }' "$work/rows"
} >"$work/report"
cat "$work/report"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
	cat "$work/report" >>"$GITHUB_STEP_SUMMARY"
fi

if [ -s "$work/over" ]; then
	echo
	echo "RESOURCE CHECK FAILED (budgets in ${budgets}):" >&2
	sed 's/^/  /' "$work/over" >&2
	exit 1
fi
echo
echo "RESOURCE CHECK PASSED"
