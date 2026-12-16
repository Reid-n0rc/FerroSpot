#!/bin/sh
# Print the pinned upstream submodule commits as a GitHub Actions output:
#   build_args<<EOF
#   MMDVMHOST_REF=<sha>
#   ...
#   EOF
# Run from the repo root.
set -eu

echo "build_args<<EOF"
git submodule status | while read -r sha path _; do
	name=$(basename "$path" | tr '[:lower:]' '[:upper:]')
	printf '%s_REF=%s\n' "$name" "$(printf '%s' "$sha" | tr -d '+-')"
done
echo "EOF"
