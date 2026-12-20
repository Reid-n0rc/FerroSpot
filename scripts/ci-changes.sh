#!/bin/sh
# Which CI jobs a pull request needs, from the paths it changes (#256).
#
# Reads changed paths, one per line, on stdin (`git diff --name-only
# <base>...HEAD`) and prints GitHub step outputs:
#   code=true|false  false only when every path is documentation (docs/**,
#                    any *.md, img/**): the Rust, web, coverage and image jobs
#                    are skipped, and CI OK still reports.
#   ux=true|false    the UX suite's inputs changed (as ux.yml's old paths filter).
# An empty list (nothing to compare, or the diff failed) counts as code, so a
# doubt always runs everything. Events other than pull requests don't call it.
#
# Usage: git diff --name-only "$BASE...HEAD" | scripts/ci-changes.sh >> "$GITHUB_OUTPUT"
set -eu

code=false
ux=false
seen=0
while IFS= read -r path || [ -n "$path" ]; do
	[ -n "$path" ] || continue
	seen=1
	case $path in
	docs/* | img/* | *.md) continue ;;
	esac
	code=true
	case $path in
	web/* | crates/* | rootfs/* | Dockerfile | examples/simulator.toml | \
		scripts/ux-test.sh | scripts/run-when-configured-test.sh | \
		.github/workflows/ci.yml | .github/workflows/ux.yml)
		ux=true
		;;
	esac
done

if [ "$seen" -eq 0 ]; then
	code=true
	ux=true
fi
echo "code=$code"
echo "ux=$ux"
