#!/bin/sh
# Print the pinned upstream submodule commits as a GitHub Actions output:
#   build_args<<EOF_<random>
#   MMDVMHOST_REF=<sha>
#   ...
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

printf 'build_args<<%s\n' "$delim"
printf '%s' "$out"
printf '%s\n' "$delim"
