#!/bin/sh
# usage: image-platforms.sh <index.json> <expected count>
# Prints "<digest><TAB><os/arch[/variant]>" for each platform image in an OCI
# image index, skipping BuildKit's attestation manifests (platform
# unknown/unknown). Fails unless exactly <expected count> are found, so a
# platform can't drop out of the publish scan unnoticed.
set -euf

if [ $# -ne 2 ]; then
	echo "usage: image-platforms.sh <index.json> <expected count>" >&2
	exit 2
fi

out=$(jq -r '.manifests[]
	| select(.platform.os == "linux" and .platform.architecture != "unknown")
	| [.digest, ([.platform.os, .platform.architecture, .platform.variant // empty] | join("/"))]
	| @tsv' < "$1")
n=$(printf '%s' "$out" | grep -c . || true)
if [ "$n" -ne "$2" ]; then
	echo "image-platforms.sh: expected $2 platform images, found $n" >&2
	exit 1
fi
printf '%s\n' "$out"
