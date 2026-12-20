#!/bin/sh
# Size ratchet (NFR-1, issue #93): the compressed image per architecture and
# the gzip size of the web bundle, compared with docs/resource-baseline.toml.
#
# Usage:
#   scripts/size-check.sh image <image> <arch>   print `image_gzip_bytes_<arch> = N`
#   scripts/size-check.sh web <dist-dir>         print `web_gzip_bytes = N` and
#       `web_catalogue_gzip_bytes_max = N`
#   scripts/size-check.sh compare <measured> [baseline]
#       <measured> holds lines printed by the two commands above. Exit 1 if a
#       value grew more than size_max_growth_percent over the baseline, or the
#       baseline lacks it. A PR that grows on purpose updates the baseline.
#       A key ending in `_max` is a ceiling instead: over it fails.
# Env: ENGINE=docker|podman (default: docker if present, else podman)
set -eu

here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=/dev/null # lib/resource-lib.sh, checked on its own
. "$here/lib/resource-lib.sh"

usage() {
	sed -n '5,11p' "$0" | sed 's/^# \{0,1\}//' >&2
	exit 2
}

case ${1:-} in
image)
	[ $# -eq 3 ] || usage
	engine=${ENGINE:-$(command -v docker >/dev/null 2>&1 && echo docker || echo podman)}
	case $3 in
	'' | *[!a-z0-9]*) echo "arch must be lowercase letters and digits, got '$3'" >&2 && exit 2 ;;
	esac
	bytes=$("$engine" save "$2" | gzip -6 | wc -c | tr -d ' ')
	echo "image_gzip_bytes_$3 = $bytes"
	;;
web)
	[ $# -eq 2 ] || usage
	[ -f "$2/index.html" ] || {
		echo "$2 is not a built web/dist (no index.html)" >&2
		exit 2
	}
	total=0
	largest=0
	# The .gz copies (scripts/precompress.mjs, #267) are the same files again.
	for f in $(find "$2" -type f ! -name '*.gz' | LC_ALL=C sort); do
		bytes=$(gzip -9 -c -- "$f" | wc -c)
		case ${f##*/} in
		# A translation (docs/i18n.md): loaded on demand, one per language,
		# each under its own ceiling, so a new language or more translated
		# text never moves the app's ratchet.
		i18n-*.js) [ "$bytes" -gt "$largest" ] && largest=$bytes ;;
		*) total=$((total + bytes)) ;;
		esac
	done
	echo "web_gzip_bytes = $total"
	echo "web_catalogue_gzip_bytes_max = $largest"
	;;
compare)
	[ $# -ge 2 ] || usage
	measured=$2
	baseline=${3:-$here/../docs/resource-baseline.toml}
	max=$(conf_get "$baseline" size_max_growth_percent) || {
		echo "no size_max_growth_percent in $baseline" >&2
		exit 2
	}
	bad=0
	echo "| Size | Measured | Baseline | Change | Result |"
	echo "|---|---|---|---|---|"
	for key in $(conf_keys "$measured"); do
		m=$(conf_get "$measured" "$key")
		if ! base=$(conf_get "$baseline" "$key"); then
			echo "| $key | $(kib "$m") KiB | - | - | NO BASELINE |"
			echo "add \`$key = $m\` to $baseline" >&2
			bad=1
			continue
		fi
		case $key in
		*_max)
			if within "$m" "$base"; then result=ok; else
				result="OVER (ceiling)"
				bad=1
			fi
			echo "| $key | $(kib "$m") KiB | $(kib "$base") KiB (ceiling) | - | $result |"
			continue
			;;
		esac
		change=$(growth_percent "$m" "$base") || {
			echo "| $key | $(kib "$m") KiB | $base | - | BAD BASELINE |"
			bad=1
			continue
		}
		if ratchet_ok "$m" "$base" "$max"; then
			result=ok
			if ! ratchet_ok "$base" "$m" "$max"; then
				result="ok (shrank: lower the baseline to $m)"
			fi
		else
			result="OVER (+${max}% allowed)"
			bad=1
		fi
		echo "| $key | $(kib "$m") KiB | $(kib "$base") KiB | ${change}% | $result |"
	done
	if [ "$bad" = 1 ]; then
		echo "SIZE CHECK FAILED: grew more than ${max}% over $baseline, or no baseline." \
			"If the growth is intended, update the baseline in this PR and say why." >&2
		exit 1
	fi
	;;
*) usage ;;
esac
