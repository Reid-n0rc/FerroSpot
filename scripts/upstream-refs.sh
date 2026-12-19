#!/bin/sh
# Print the pinned upstream submodule commits, and FerroSpot's own commit,
# ref name and build time, as a GitHub Actions output:
#   build_args<<EOF_<random>
#   MMDVMHOST_REF=<sha>
#   ...
#   FERROSPOT_COMMIT=<sha>
#   FERROSPOT_REFNAME=<branch or tag>
#   FERROSPOT_BUILD_DATE=<UTC, RFC 3339>
#   EOF_<random>
# Run from the repo root.
set -euf

status=$(git submodule status)
if [ -z "$status" ]; then
	echo "upstream-refs.sh: no git submodules found" >&2
	exit 1
fi

if [ -r /dev/urandom ]; then
	delim="EOF_$(od -An -tx1 -N16 /dev/urandom | tr -d ' \t\n')"
else
	delim="EOF_$$_$(date +%s)"
fi

out=""
while IFS= read -r line; do
	[ -n "$line" ] || continue
	# git submodule status prefixes each line with ' ', '-', '+', or 'U'.
	trimmed=${line#[-+U ]}
	# shellcheck disable=SC2086 # split "<sha> <path> [describe]" into $1 $2
	set -- $trimmed
	sha=${1:-}
	path=${2:-}
	if ! printf '%s\n' "$sha" | grep -Eq '^[0-9a-fA-F]{40}$'; then
		echo "upstream-refs.sh: invalid submodule SHA '$sha' in line '$line'" >&2
		exit 1
	fi
	# MMDVM-Display -> MMDVM_DISPLAY_REF (a build arg can't contain '-').
	name=$(basename -- "$path" | tr '[:lower:]-' '[:upper:]_')
	if ! printf '%s\n' "$name" | grep -Eq '^[A-Z0-9_]+$'; then
		echo "upstream-refs.sh: invalid submodule name '$name' from '$path'" >&2
		exit 1
	fi
	out="${out}${name}_REF=${sha}
"
done <<EOF
$status
EOF

# FerroSpot's own commit and ref, and the build time, for the About page
# (#259): the image sets them as FSP_BUILD_* (Dockerfile, runtime stage).
head=$(git rev-parse HEAD)
if ! printf '%s\n' "$head" | grep -Eq '^[0-9a-fA-F]{40}$'; then
	echo "upstream-refs.sh: invalid HEAD commit '$head'" >&2
	exit 1
fi
# GITHUB_REF_NAME in CI: main, v0.2.0, or 123/merge for a pull request.
refname=${GITHUB_REF_NAME:-$(git rev-parse --abbrev-ref HEAD)}
if ! printf '%s\n' "$refname" | grep -Eq '^[A-Za-z0-9._/-]{1,100}$'; then
	refname=unknown
fi
out="${out}FERROSPOT_COMMIT=${head}
FERROSPOT_REFNAME=${refname}
FERROSPOT_BUILD_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)
"

printf 'build_args<<%s\n' "$delim"
printf '%s' "$out"
printf '%s\n' "$delim"
