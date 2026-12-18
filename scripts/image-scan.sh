#!/bin/sh
# usage: image-scan.sh <grype> <image> < platforms.tsv
# Scans <image>@<digest> for each "<digest><TAB><platform>" line (the output
# of image-platforms.sh) straight from the registry, with the same policy as
# the image workflow's scan job: fail on a fixed High or Critical finding.
# Stops at the first platform that fails, or if there are no lines at all.
set -euf

if [ $# -ne 2 ]; then
	echo "usage: image-scan.sh <grype> <image> < platforms.tsv" >&2
	exit 2
fi
grype=$1
image=$2
tab=$(printf '\t')
scanned=0
while IFS="$tab" read -r digest platform; do
	if [ -z "$digest" ] || [ -z "$platform" ]; then
		echo "image-scan.sh: malformed line: ${digest}${tab}${platform}" >&2
		exit 1
	fi
	echo "::group::${platform} ${digest}"
	"$grype" "registry:${image}@${digest}" --platform "$platform" --only-fixed --fail-on high
	echo "::endgroup::"
	scanned=$((scanned + 1))
done
if [ "$scanned" -eq 0 ]; then
	echo "image-scan.sh: nothing to scan" >&2
	exit 1
fi
