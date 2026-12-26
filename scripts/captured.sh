#!/bin/sh
# img/screenshots/CAPTURED.md, built from one file per entry (#816).
#
# Each change that captures screenshots adds its own entry,
# img/screenshots/captured/<YYYY-MM-DD>-<topic>.md (lowercase letters, digits
# and hyphens), saying when, from what and how. captured/history.md holds
# the log from before #816. Two PRs then add two files, never the same lines,
# so they can't conflict. CAPTURED.md isn't committed (.gitignore): this
# script writes it, newest entry first and the history last.
#
# Usage: scripts/captured.sh          write img/screenshots/CAPTURED.md
#        scripts/captured.sh --check  check the entries; exit 1 with what to
#                                     fix (scripts/shell-tests.sh runs it)
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
shots="$root/img/screenshots"
dir="$shots/captured"
fix="move the text into img/screenshots/captured/<YYYY-MM-DD>-<topic>.md and run scripts/captured.sh"

case ${1:-} in
'' | --check) ;;
*)
	echo "Usage: $0 [--check]" >&2
	exit 2
	;;
esac

if [ ! -d "$dir" ]; then
	echo "FAIL: $dir is missing" >&2
	exit 1
fi

# The entries, newest first (the date leads the name), then the history.
entries() {
	find "$dir" -maxdepth 1 -type f -name '*.md' ! -name README.md ! -name history.md |
		LC_ALL=C sort -r
	[ ! -f "$dir/history.md" ] || echo "$dir/history.md"
}

if [ "${1:-}" = --check ]; then
	bad=0
	fail() {
		echo "FAIL: $1" >&2
		bad=1
	}
	if git -C "$root" ls-files --error-unmatch img/screenshots/CAPTURED.md >/dev/null 2>&1; then
		fail "img/screenshots/CAPTURED.md is committed, but it is generated now: $fix, then git rm --cached img/screenshots/CAPTURED.md"
	fi
	for f in "$dir"/*; do
		[ -e "$f" ] || continue
		name=$(basename "$f")
		case $name in
		README.md | history.md) ;;
		[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-?*.md)
			topic=${name#??????????-}
			topic=${topic%.md}
			case $topic in
			*[!a-z0-9-]*) fail "captured/$name: the topic may hold only a-z, 0-9 and -" ;;
			esac
			;;
		*) fail "captured/$name: name an entry <YYYY-MM-DD>-<topic>.md" ;;
		esac
		if ! grep -q '[^[:space:]]' "$f"; then
			fail "captured/$name is empty"
		fi
		if grep -qE '^(<<<<<<<|>>>>>>>)( |$)' "$f"; then
			fail "captured/$name holds merge conflict markers"
		fi
	done
	exit "$bad"
fi

{
	echo "<!-- Written by scripts/captured.sh from captured/*.md. Edit those, not this file. -->"
	echo
	echo "# When and from what the screenshots were captured"
	entries | while IFS= read -r f; do
		echo
		cat -- "$f"
	done
} >"$shots/CAPTURED.md"
echo "wrote $shots/CAPTURED.md"
