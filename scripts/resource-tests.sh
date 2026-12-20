#!/bin/sh
# Unit tests for the resource, size and headless checks (issue #93, NFR-13):
# the helpers in scripts/lib/resource-lib.sh on fixture input, and
# scripts/size-check.sh and scripts/headless-check.sh end to end with a stub
# container engine. Nothing here starts a container.
#
# Usage: scripts/resource-tests.sh   (exit status 1 if any check fails)
# Fixture text is single-quoted on purpose: its `$` must stay literal.
# shellcheck disable=SC2016
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
# shellcheck source=/dev/null # lib/resource-lib.sh, checked on its own
. "$root/scripts/lib/resource-lib.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

checks=0
failures=0
current=""

begin() { current=$1; }

# expect <description> <command...>: one assertion.
expect() {
	desc=$1
	shift
	checks=$((checks + 1))
	if ! "$@"; then
		failures=$((failures + 1))
		echo "FAIL: $current: $desc" >&2
	fi
}

# is <expected> <command...>: the command succeeds and prints exactly <expected>.
is() {
	want=$1
	shift
	got=$("$@" 2>&1) || got="<exit $?> $got"
	[ "$got" = "$want" ] || {
		echo "    want: $want" >&2
		echo "    got:  $got" >&2
		return 1
	}
}

fails() { ! "$@" >/dev/null 2>&1; }
quiet() { "$@" >/dev/null 2>&1; }

# prints <expected> <command...>: prints exactly <expected>, whatever its status.
prints() {
	want=$1
	shift
	got=$("$@" 2>&1) || true
	[ "$got" = "$want" ] || {
		echo "    want: $want" >&2
		echo "    got:  $got" >&2
		return 1
	}
}

fixture() { # <name> <text>: write a fixture file, print its path
	printf '%s\n' "$2" >"$work/$1"
	echo "$work/$1"
}

# --- conf_get / conf_keys ----------------------------------------------------

begin conf_get
f=$(fixture budgets.toml '# comment = 3
memory_peak_mib = 192
limit_memory = "256m"   # with a comment
idle_cpu_percent = 1.0
steady_cpu_percent = "none"

  indented = 7')
expect "number" is 192 conf_get "$f" memory_peak_mib
expect "quoted string, inline comment" is 256m conf_get "$f" limit_memory
expect "decimal" is 1.0 conf_get "$f" idle_cpu_percent
expect "none" is none conf_get "$f" steady_cpu_percent
expect "indented key" is 7 conf_get "$f" indented
expect "missing key fails" fails conf_get "$f" nope
expect "commented key is not a key" fails conf_get "$f" comment
expect "keys in order" is "memory_peak_mib limit_memory idle_cpu_percent steady_cpu_percent indented" \
	sh -c '. "$1"; conf_keys "$2" | tr "\n" " " | sed "s/ $//"' _ "$root/scripts/lib/resource-lib.sh" "$f"

begin "budget and baseline files parse"
for k in limit_memory limit_cpus limit_pids memory_steady_mib memory_peak_mib ferrospot_rss_mib \
	idle_cpu_percent steady_cpu_percent writes_per_10min_kib load_sse_clients load_put_kib \
	soak_growth_mib idle_seconds steady_seconds; do
	expect "budgets has $k" quiet conf_get "$root/docs/resource-budgets.toml" "$k"
done
for k in size_max_growth_percent image_gzip_bytes_arm64 web_gzip_bytes web_catalogue_gzip_bytes_max; do
	expect "baseline has $k" quiet conf_get "$root/docs/resource-baseline.toml" "$k"
done

# --- kv_get / io_write_bytes -------------------------------------------------

begin kv_get
f=$(fixture cpu.stat 'usage_usec 6936
user_usec 1387
system_usec 5548')
expect "cpu.stat usage_usec" is 6936 kv_get "$f" usage_usec
expect "missing key fails" fails kv_get "$f" nr_periods
f=$(fixture status 'Name:	ferrospot
VmPeak:	  30000 kB
VmRSS:	   9876 kB')
expect "VmRSS with colon" is 9876 kv_get "$f" VmRSS

begin io_write_bytes
f=$(fixture io.stat '8:0 rbytes=100 wbytes=4096 rios=1 wios=1 dbytes=0 dios=0
254:1 rbytes=0 wbytes=8192 rios=0 wios=2 dbytes=0 dios=0')
expect "sums devices" is 12288 io_write_bytes "$f"
expect "empty file is 0" is 0 io_write_bytes "$(fixture empty '')"

# --- arithmetic ----------------------------------------------------------------

begin arithmetic
expect "1% of a core" is 1.00 cpu_percent 600000 60
expect "zero seconds fails" fails cpu_percent 1 0
expect "mib" is 128.0 mib 134217728
expect "kib" is 1.5 kib 1536
expect "scale 120 s to 600 s" is 5000 scale 1000 120 600
expect "scale zero fails" fails scale 1 0 600
expect "within: below" within 127.9 128
expect "within: equal" within 128 128
expect "within: above fails" fails within 128.1 128
expect "within: none passes" within 999 none
expect "within: empty passes" within 999 ""
expect "growth +10%" is 10.0 growth_percent 110 100
expect "growth -25%" is -25.0 growth_percent 75 100
expect "growth with zero baseline fails" fails growth_percent 1 0
expect "ratchet: +10% is ok" ratchet_ok 110 100 10
expect "ratchet: +10.1% fails" fails ratchet_ok 110.1 100 10
expect "ratchet: shrink is ok" ratchet_ok 50 100 10

# --- leak_growth / max_of ------------------------------------------------------

begin leak_growth
seq_file() { # <name> <first> <step> <count>
	awk -v a="$2" -v s="$3" -v n="$4" 'BEGIN { for (i = 0; i < n; i++) print a + i * s }' >"$work/$1"
	echo "$work/$1"
}
expect "flat memory: 0" is 0 leak_growth "$(seq_file flat 1000 0 20)" 0
expect "steady climb: last quarter minus first" is 1500 leak_growth "$(seq_file climb 1000 100 20)" 0
f=$(fixture warm '9999999
9999999
1000
1000
1000
1000
1000
1000
1000
1000')
expect "warm-up samples are skipped" is 0 leak_growth "$f" 2
expect "fewer than 8 samples fails" fails leak_growth "$(seq_file short 1 1 9)" 2
expect "max_of" is 30 max_of "$(fixture nums '10
30
20')"
expect "max_of empty fails" fails max_of "$(fixture none '')"

begin cpu_by_process
before=$(fixture t0 '1 (s6-svscan) 10
42 (ferrospot) 100
50 (MMDVM-Host) 200
51 (DMRGateway) 300
52 (DMRGateway) 0
60 (sleep) 5')
after=$(fixture t1 '1 (s6-svscan) 10
42 (ferrospot) 106
50 (MMDVM-Host) 230
51 (DMRGateway) 303
52 (DMRGateway) 3
61 (sh) 50
60 (other) 99')
expect "per program, busiest first, idle and new or reused pids left out" \
	is "MMDVM-Host 0.50
DMRGateway 0.10
ferrospot 0.10" cpu_by_process "$before" "$after" 100 60

# --- allowlist -----------------------------------------------------------------

begin allowlist
f=$(fixture allow '# comment
pkg libasound2t64 audio mode plays voice prompts
file /usr/share/fonts/x.ttf a reason')
expect "valid allowlist" allowlist_errors "$f"
expect "pkg entries" is libasound2t64 allowlist_entries "$f" pkg
expect "file entries" is /usr/share/fonts/x.ttf allowlist_entries "$f" file
expect "entry without a reason is rejected" prints "1: pkg libx11-6" \
	allowlist_errors "$(fixture noreason 'pkg libx11-6')"
expect "unknown kind is rejected" fails allowlist_errors "$(fixture badkind 'lib libx11-6 why')"
expect "the repo allowlist is valid" allowlist_errors "$root/container/headless-allowlist.txt"

# --- headless: packages and files ----------------------------------------------

begin "headless packages"
pkgs=$(fixture pkgs 'base-files
libx11-6
libxxhash0
libxml2
libxcb1
fonts-dejavu-core
libasound2t64
libwayland-client0
chromium
libdrm2
kbd
mosquitto
libmosquitto1
libwebsockets19t64
libgtk-3-0t64
libqt6core6t64
login
util-linux')
allow=$(fixture allow2 'pkg libasound2t64 future audio mode')
expect "flags GUI, font, browser, DRM and keyboard packages, not the rest" \
	is "libx11-6 libxcb1 fonts-dejavu-core libwayland-client0 chromium libdrm2 kbd libgtk-3-0t64 libqt6core6t64" \
	sh -c '. "$1"; headless_offenders "$2" "$HEADLESS_PKG_DENY" "$3" pkg | tr "\n" " " | sed "s/ $//"' \
	_ "$root/scripts/lib/resource-lib.sh" "$pkgs" "$allow"
expect "today's package set is clean" is "" \
	sh -c '. "$1"; headless_offenders "$2" "$HEADLESS_PKG_DENY" "$3" pkg' \
	_ "$root/scripts/lib/resource-lib.sh" "$(fixture today 'adduser
bash
libc6
libmosquitto1
libxxhash0
mosquitto
ncurses-base
util-linux')" "$allow"

begin "headless files"
files=$(fixture files '/usr/local/bin/ferrospot
/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf
/usr/lib/aarch64-linux-gnu/libX11.so.6
/usr/lib/aarch64-linux-gnu/libX11.so.6.4.0
/usr/lib/aarch64-linux-gnu/libxxhash.so.0
/usr/lib/aarch64-linux-gnu/dri/vc4_dri.so
/usr/lib/aarch64-linux-gnu/libasound.so.2
/usr/lib/aarch64-linux-gnu/libmosquitto.so.1
/etc/X11
/usr/bin/Xorg
/opt/chromium/chrome
/usr/share/ferrospot/examples/simulator.toml')
allow=$(fixture allow3 'file /usr/lib/aarch64-linux-gnu/libasound.so.2 future audio mode')
expect "flags fonts, X11, DRI and Xorg files, honours the allowlist" \
	is "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf /usr/lib/aarch64-linux-gnu/libX11.so.6 /usr/lib/aarch64-linux-gnu/libX11.so.6.4.0 /usr/lib/aarch64-linux-gnu/dri/vc4_dri.so /etc/X11 /usr/bin/Xorg" \
	sh -c '. "$1"; headless_offenders "$2" "$HEADLESS_FILE_DENY" "$3" file | tr "\n" " " | sed "s/ $//"' \
	_ "$root/scripts/lib/resource-lib.sh" "$files" "$allow"

# --- headless: scripts that need a terminal ------------------------------------

begin "tty scan"
ok_script=$(fixture ok.run '#!/command/with-contenv sh
# a getty in a comment is fine
set -eu
while read -r line; do
	echo "$line"
done <"$1"
grep x /etc/passwd | while read -r l; do :; done
read -r first </run/file
echo "anyone can read telemetry" >&2
cat >/run/acl <<EOF
pattern read #
user fsp
read stuff here
EOF
n=$((1 << 2))
exec sleep infinity')
expect "redirected, piped and quoted reads, here-docs and comments pass" is "" tty_offenders "$ok_script"
bad_script=$(fixture bad.run '#!/bin/sh
exec /sbin/agetty 115200 ttyAMA0
read -r answer
stty -echo
exec </dev/console
while read -r x; do :; done
if [ -t 0 ]; then echo tty; fi
docker exec -it foo sh
read -r ok_line # headless: ok fixture shows the exemption')
expect "flags getty, stdin read, stty, console, unredirected loop, -t and -it" \
	is "$bad_script:2: exec /sbin/agetty 115200 ttyAMA0
$bad_script:3: read -r answer
$bad_script:4: stty -echo
$bad_script:5: exec </dev/console
$bad_script:6: while read -r x; do :; done
$bad_script:7: if [ -t 0 ]; then echo tty; fi
$bad_script:8: docker exec -it foo sh" tty_offenders "$bad_script"
shift_then_read=$(fixture shift.run 'n=$((x << 2))
read -r y')
expect "an arithmetic shift does not start a here-document" \
	is "$shift_then_read:2: read -r y" tty_offenders "$shift_then_read"
expect "the repo's services and helpers pass" is "" \
	sh -c '. "$1"; shift; tty_offenders "$@"' _ "$root/scripts/lib/resource-lib.sh" \
	"$root"/rootfs/etc/s6-overlay/s6-rc.d/*/run "$root"/rootfs/usr/local/lib/ferrospot/*

begin "process tty scan"
f=$(fixture procs 'proc 1 0 (s6-svscan)
proc 42 0 (ferrospot)
proc 77 34816 (bash)
fd 42 /dev/null
fd 42 socket:[1234]
fd 77 /dev/pts/0
fd 80 /dev/console')
expect "flags a controlling tty and open terminals" is "pid 77 ((bash)) has controlling tty 34816
pid 77 holds /dev/pts/0 open
pid 80 holds /dev/console open" proc_tty_offenders "$f"
expect "clean dump passes" is "" proc_tty_offenders "$(fixture procs2 'proc 1 0 (s6-svscan)
fd 1 /dev/null')"

# --- size-check.sh -------------------------------------------------------------

begin "size-check compare"
base=$(fixture base.toml 'size_max_growth_percent = 10
image_gzip_bytes_arm64 = 1000
web_gzip_bytes = 100')
out="$work/size.out"
sz() { sh "$root/scripts/size-check.sh" "$@" >"$out" 2>&1; }
expect "within 10% passes" sz compare "$(fixture m1 'image_gzip_bytes_arm64 = 1100
web_gzip_bytes = 100')" "$base"
expect "over 10% fails" fails sz compare "$(fixture m2 'image_gzip_bytes_arm64 = 1101')" "$base"
expect "names the over-budget size" grep -q 'image_gzip_bytes_arm64.*OVER' "$out"
expect "missing baseline fails" fails sz compare "$(fixture m3 'image_gzip_bytes_armv7 = 5')" "$base"
expect "says what to add" grep -q 'add `image_gzip_bytes_armv7 = 5`' "$out"
expect "shrinking passes" sz compare "$(fixture m4 'web_gzip_bytes = 50')" "$base"
expect "and suggests lowering the baseline" grep -q 'lower the baseline to 50' "$out"
expect "a _max key is a ceiling: under it passes" sz compare "$(fixture m5 'web_catalogue_gzip_bytes_max = 25600')" \
	"$(fixture base2.toml 'size_max_growth_percent = 10
web_catalogue_gzip_bytes_max = 25600')"
expect "with no shrink hint" fails grep -q 'lower the baseline' "$out"
expect "over the ceiling fails" fails sz compare "$(fixture m6 'web_catalogue_gzip_bytes_max = 25601')" "$work/base2.toml"
expect "names the ceiling" grep -q 'web_catalogue_gzip_bytes_max.*OVER (ceiling)' "$out"
expect "no command is a usage error" fails sz

begin "size-check web"
mkdir -p "$work/dist/assets"
printf '<div id="root"></div>\n' >"$work/dist/index.html"
awk 'BEGIN { for (i = 0; i < 2000; i++) print "const a = 1;" }' >"$work/dist/assets/app.js"
expect "measures gzip bytes" sz web "$work/dist"
want=$(($(gzip -9 -c "$work/dist/index.html" | wc -c) + $(gzip -9 -c "$work/dist/assets/app.js" | wc -c)))
expect "sum of per-file gzip sizes" grep -qx "web_gzip_bytes = $want" "$out"
gzip -9 -k "$work/dist/assets/app.js"
expect "measures with precompressed copies" sz web "$work/dist"
expect "leaves the .gz copies out" grep -qx "web_gzip_bytes = $want" "$out"
expect "no translations: a largest catalogue of 0" grep -qx "web_catalogue_gzip_bytes_max = 0" "$out"
awk 'BEGIN { for (i = 0; i < 300; i++) print "\"k" i "\": \"v" i "\"," }' >"$work/dist/assets/i18n-de-abc.js"
printf 'export default {}\n' >"$work/dist/assets/i18n-fr-def.js"
expect "measures with translations" sz web "$work/dist"
expect "leaves the translations out of the bundle" grep -qx "web_gzip_bytes = $want" "$out"
expect "reports the largest translation" grep -qx "web_catalogue_gzip_bytes_max = $(gzip -9 -c "$work/dist/assets/i18n-de-abc.js" | wc -c)" "$out"
expect "a directory without index.html fails" fails sz web "$work/dist/assets"

begin "size-check image (stub engine)"
mkdir -p "$work/bin"
printf '#!/bin/sh\n[ "$1" = save ] && head -c 4096 /dev/zero\n' >"$work/bin/engine"
chmod +x "$work/bin/engine"
expect "prints the key for the arch" sh -c 'ENGINE="$1" sh "$2" image img arm64 | grep -q "^image_gzip_bytes_arm64 = [0-9][0-9]*$"' \
	_ "$work/bin/engine" "$root/scripts/size-check.sh"
expect "rejects an odd arch name" fails env ENGINE="$work/bin/engine" sh "$root/scripts/size-check.sh" image img 'arm/v7'

# --- headless-check.sh (stub engine) -------------------------------------------

begin "headless-check image"
mkdir -p "$work/img/etc/s6-overlay/s6-rc.d/svc" "$work/img/usr/local/lib/ferrospot"
printf '#!/bin/sh\nexec sleep infinity\n' >"$work/img/etc/s6-overlay/s6-rc.d/svc/run"
printf '#!/bin/sh\necho ok\n' >"$work/img/usr/local/lib/ferrospot/helper"
printf '\177ELF\001read -r x\n' >"$work/img/usr/local/lib/ferrospot/binary"
# The stub answers the three runs headless-check.sh makes, from $FIX_*.
cat >"$work/bin/hc-engine" <<'EOF'
#!/bin/sh
case "$*" in
*dpkg-query*) cat "$FIX_PKGS" ;;
*" find "*) cat "$FIX_FILES" ;;
*" tar "*) tar -C "$FIX_ROOT" -cf - etc/s6-overlay/s6-rc.d usr/local/lib/ferrospot ;;
*) exit 1 ;;
esac
EOF
chmod +x "$work/bin/hc-engine"
hc_run() { # <pkgs> <files> [allowlist]
	FIX_PKGS=$1 FIX_FILES=$2 FIX_ROOT="$work/img" ENGINE="$work/bin/hc-engine" \
		sh "$root/scripts/headless-check.sh" image img "${3:-$root/container/headless-allowlist.txt}" \
		>"$out" 2>&1
}
clean_pkgs=$(fixture cp 'mosquitto:arm64
libc6')
clean_files=$(fixture cf '/usr/local/bin/ferrospot')
expect "clean image passes" hc_run "$clean_pkgs" "$clean_files"
expect "reports what it scanned" grep -q 'no script needs a terminal (2 scanned)' "$out"
expect "a font package fails" fails hc_run "$(fixture fp 'fonts-dejavu-core')" "$clean_files"
expect "a GUI library file fails" fails hc_run "$clean_pkgs" "$(fixture ff '/usr/lib/libgtk-3.so.0')"
expect "allowlisted package passes" hc_run "$(fixture ap 'libasound2t64')" "$clean_files" \
	"$(fixture al 'pkg libasound2t64 future audio mode')"
expect "malformed allowlist fails" fails hc_run "$clean_pkgs" "$clean_files" "$(fixture bl 'pkg libx11-6')"
expect "empty package list fails" fails hc_run "$(fixture ep '')" "$clean_files"
printf '#!/bin/sh\nread -r x\n' >"$work/img/etc/s6-overlay/s6-rc.d/svc/run"
expect "a service reading stdin fails" fails hc_run "$clean_pkgs" "$clean_files"
expect "and is named" grep -q 'svc/run:2: read -r x' "$out"

begin "headless-check scripts"
expect "scripts mode passes clean files" quiet sh "$root/scripts/headless-check.sh" scripts "$ok_script"
expect "scripts mode fails a getty" fails sh "$root/scripts/headless-check.sh" scripts "$bad_script"
expect "no mode is a usage error" fails sh "$root/scripts/headless-check.sh"

echo "$checks checks, $failures failed"
[ "$failures" -eq 0 ]
