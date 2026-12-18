#!/bin/sh
# usage: check-cargo-crates.sh <grype CycloneDX JSON> <crate>...
# Prints the sorted Rust package URLs (pkg:cargo/...) the scan found and fails
# if any named crate is missing: then the binaries were not built with
# cargo-auditable and the scan can't see their dependencies.
set -euf

if [ $# -lt 2 ]; then
	echo "usage: check-cargo-crates.sh <cyclonedx.json> <crate>..." >&2
	exit 2
fi
report=$1
shift

purls=$(jq -r '.components[]? | .purl // empty | select(startswith("pkg:cargo/"))' < "$report" | sort -u)
printf '%s\n' "$purls"
missing=0
for crate in "$@"; do
	if ! printf '%s\n' "$purls" | grep -q "^pkg:cargo/${crate}@"; then
		echo "check-cargo-crates.sh: the scan does not list the ${crate} crate" >&2
		missing=1
	fi
done
exit "$missing"
