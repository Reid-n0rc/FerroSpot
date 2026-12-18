#!/bin/sh
# Headless check (NFR-1): the Pi runs without a display, keyboard or browser.
# Fails if the image carries a display or GUI stack (X11, Wayland, GTK/Qt,
# a browser, framebuffer or KMS userland, fonts, ALSA/PulseAudio/PipeWire),
# or if a service or helper script needs a terminal or console (a getty,
# terminal control, /dev/tty or /dev/console, a `read` from stdin, `-t`).
#
# Usage:
#   scripts/headless-check.sh image <image> [allowlist]
#       package database and file scan of the image, plus the TTY scan of its
#       s6 services and helpers
#   scripts/headless-check.sh scripts <file>...
#       the TTY scan only, on scripts in the repo
#
# Exceptions go in container/headless-allowlist.txt, one per line, each with
# a reason: `pkg <package> <reason>` or `file <path> <reason>`. A script line
# that must stay is exempt with a trailing `# headless: ok <reason>`.
# Env: ENGINE=docker|podman (default: docker if present, else podman)
set -eu

here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=/dev/null # lib/resource-lib.sh, checked on its own
. "$here/lib/resource-lib.sh"

usage() {
	sed -n '8,13p' "$0" | sed 's/^# \{0,1\}//' >&2
	exit 2
}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
bad=0

scan_scripts() {
	tty_offenders "$@" >"$work/tty"
	if [ -s "$work/tty" ]; then
		echo "FAIL: scripts that need a terminal or console:" >&2
		sed 's/^/  /' "$work/tty" >&2
		bad=1
	else
		echo "ok: no script needs a terminal ($# scanned)"
	fi
}

case ${1:-} in
scripts)
	shift
	[ $# -ge 1 ] || usage
	scan_scripts "$@"
	;;
image)
	[ $# -ge 2 ] || usage
	image=$2
	allow=${3:-$here/../container/headless-allowlist.txt}
	engine=${ENGINE:-$(command -v docker >/dev/null 2>&1 && echo docker || echo podman)}
	if ! allowlist_errors "$allow" >"$work/allow.err"; then
		echo "FAIL: malformed lines in $allow (need: pkg|file <name> <reason>):" >&2
		sed 's/^/  /' "$work/allow.err" >&2
		exit 1
	fi

	# The scans run as root so `find` can see every directory; they have no
	# network and are removed when done.
	# shellcheck disable=SC2016 # dpkg-query's own format string
	"$engine" run --rm --network none --user 0:0 --entrypoint dpkg-query "$image" -W -f '${Package}\n' |
		sed 's/:.*$//; /^[[:space:]]*$/d' | LC_ALL=C sort -u >"$work/pkgs"
	[ -s "$work/pkgs" ] || {
		echo "FAIL: no package list from the image" >&2
		exit 1
	}
	headless_offenders "$work/pkgs" "$HEADLESS_PKG_DENY" "$allow" pkg >"$work/pkg.bad"
	if [ -s "$work/pkg.bad" ]; then
		echo "FAIL: display, GUI, font or sound packages in the image:" >&2
		sed 's/^/  /' "$work/pkg.bad" >&2
		bad=1
	else
		echo "ok: no display, GUI, font or sound packages ($(wc -l <"$work/pkgs" | tr -d ' ') scanned)"
	fi

	"$engine" run --rm --network none --user 0:0 --entrypoint find "$image" / -xdev \
		\( -path /proc -o -path /sys -o -path /dev \) -prune -o -print >"$work/files"
	headless_offenders "$work/files" "$HEADLESS_FILE_DENY" "$allow" file >"$work/file.bad"
	if [ -s "$work/file.bad" ]; then
		echo "FAIL: display, GUI, font or sound files in the image:" >&2
		sed 's/^/  /' "$work/file.bad" >&2
		bad=1
	else
		echo "ok: no display, GUI, font or sound files ($(wc -l <"$work/files" | tr -d ' ') scanned)"
	fi

	mkdir "$work/fs"
	"$engine" run --rm --network none --user 0:0 --entrypoint tar "$image" -C / -cf - \
		etc/s6-overlay/s6-rc.d usr/local/lib/ferrospot | tar -xf - -C "$work/fs"
	find "$work/fs/etc/s6-overlay/s6-rc.d" -type f \
		\( -name run -o -name up -o -name down -o -name finish \) >"$work/scripts"
	# Scripts only: the directory also holds the broker binary.
	find "$work/fs/usr/local/lib/ferrospot" -type f | while IFS= read -r f; do
		if [ "$(head -c 2 "$f")" = '#!' ]; then echo "$f"; fi
	done >>"$work/scripts"
	# shellcheck disable=SC2046 # paths from the image's own tree, no spaces
	scan_scripts $(cat "$work/scripts")
	;;
*) usage ;;
esac

if [ "$bad" = 1 ]; then
	echo "HEADLESS CHECK FAILED" >&2
	exit 1
fi
echo "HEADLESS CHECK PASSED"
