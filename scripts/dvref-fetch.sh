#!/usr/bin/env bash
# shellcheck shell=bash
# Fetch the DVRef list endpoints FerroSpot uses into OUT_DIR/<list>.json
# (decision 12). Requests are spaced out: besides the per-hour quota, DVRef's
# Cloudflare front blocks bursts (error 1015).
#
# Usage: scripts/dvref-fetch.sh OUT_DIR
# Env:
#   DVREF_API_TOKEN  token for the authenticated tier (CI). Sent only in a
#                    header file, never on the command line or in logs.
#   DVREF_CALLSIGN, DVREF_CONTACT
#                    anonymous tier (no token): station callsign and a contact
#                    URL or email, as DVRef asks of hotspot software.
#   DVREF_BASE       API base (default https://dvref.com/api/v2/)
#   DVREF_SPACING    seconds between requests (default 30)
set -euo pipefail

out=${1:?usage: $0 OUT_DIR}
base=${DVREF_BASE:-https://dvref.com/api/v2/}
spacing=${DVREF_SPACING:-30}
version=$(git rev-parse --short HEAD 2>/dev/null || echo dev)

mkdir -p "$out"
tmp=$(umask 077 && mktemp -d)
trap 'rm -rf "$tmp"' EXIT
headers=$tmp/headers
(
	umask 077
	printf 'User-Agent: FerroSpot-hostfiles/%s (+https://github.com/gx1400/FerroSpot)\n' "$version"
	printf 'Accept: application/json\n'
	if [ -n "${DVREF_API_TOKEN:-}" ]; then
		printf 'Authorization: Token %s\n' "$DVREF_API_TOKEN"
	else
		: "${DVREF_CALLSIGN:?set DVREF_API_TOKEN, or DVREF_CALLSIGN and DVREF_CONTACT for the anonymous tier}"
		: "${DVREF_CONTACT:?set DVREF_CONTACT (URL or email) for the anonymous tier}"
		printf 'X-DVRef-Callsign: %s\nX-DVRef-Contact: %s\n' "$DVREF_CALLSIGN" "$DVREF_CONTACT"
	fi
) >"$headers"

# list name -> endpoint (relative to $base)
lists=(
	"ysf ysf/reflectors/?include_description=true"
	"p25 p25/reflectors/?include_description=true"
	"nxdn nxdn/reflectors/?include_description=true"
	"m17 mrefd/reflectors/?include_description=true"
	"urf urfd/reflectors/?include_description=true"
	"dmr_networks dmr/networks/?include_description=true"
)

fetch() { # name path
	local name=$1 url=$base$2 attempt code wait
	for attempt in 1 2 3; do
		code=$(curl -sS --proto '=https' --max-time 120 -H "@$headers" \
			-D "$tmp/resp-headers" -o "$tmp/$name.json" -w '%{http_code}' "$url") || code=000
		if [ "$code" = 200 ]; then
			mv "$tmp/$name.json" "$out/$name.json"
			echo "$name: HTTP 200, $(wc -c <"$out/$name.json") bytes"
			return 0
		fi
		wait=$(awk -F': *' 'tolower($1)=="retry-after"{gsub("\r","",$2); print $2}' "$tmp/resp-headers" 2>/dev/null || true)
		case $wait in '' | *[!0-9]*) wait=$((60 * attempt)) ;; esac
		[ "$wait" -gt 900 ] && wait=900
		echo "$name: HTTP $code (attempt $attempt), retrying in ${wait}s" >&2
		[ "$attempt" -lt 3 ] && sleep "$wait"
	done
	echo "$name: giving up" >&2
	return 1
}

first=1
for entry in "${lists[@]}"; do
	[ "$first" = 1 ] || sleep "$spacing"
	first=0
	fetch "${entry%% *}" "${entry#* }"
done
