#!/bin/sh
# Sign in to a FerroSpot under test (#10), as a person would on first run:
# read the setup code from the container log, create the admin, keep the
# session cookie. Sourced by the test scripts (POSIX sh).
#
#   . scripts/lib/fsp-auth.sh
#   csrf=$(fsp_sign_in "$engine" "$container" "http://127.0.0.1:$port" "$jar")
#   curl -b "$jar" ...                          # reads
#   curl -b "$jar" -H "X-CSRF-Token: $csrf" ... # changes
#
# FSP_CURL: the curl command (default `curl`); a function name works too, for
# curl in another container. The jar path is then a path in that container.

# A random admin password for this run; never a fixed one in the repo.
FSP_TEST_PASSWORD=${FSP_TEST_PASSWORD:-$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')}

# fsp_setup_code <engine> <container>: the newest setup code in the log.
fsp_setup_code() {
	"$1" logs "$2" 2>&1 |
		sed -n 's/.*Setup code: \([0-9A-Z]\{4\}-[0-9A-Z]\{4\}\).*/\1/p' | tail -n 1
}

# fsp_sign_in <engine> <container> <base URL> <cookie jar>: create the admin
# with the setup code, or sign in when it exists (after a restart). Prints the
# session's CSRF token; fails when neither works.
fsp_sign_in() {
	_e=$1 _c=$2 _base=$3 _jar=$4
	_curl=${FSP_CURL:-curl}
	if $_curl -fsS "$_base/api/v1/auth/session" | grep -q '"setup_required":true'; then
		_i=0
		until _code=$(fsp_setup_code "$_e" "$_c") && [ -n "$_code" ]; do
			_i=$((_i + 1))
			[ "$_i" -lt 30 ] || {
				echo "fsp_sign_in: no setup code in the log of $_c" >&2
				return 1
			}
			sleep 1
		done
		_path=setup
		_body=$(printf '{"setup_code":"%s","username":"admin","password":"%s"}' \
			"$_code" "$FSP_TEST_PASSWORD")
	else
		_path=login
		_body=$(printf '{"username":"admin","password":"%s"}' "$FSP_TEST_PASSWORD")
	fi
	_reply=$(printf '%s' "$_body" | $_curl -fsS -c "$_jar" -H 'Content-Type: application/json' \
		--data-binary @- "$_base/api/v1/auth/$_path") || {
		echo "fsp_sign_in: POST /api/v1/auth/$_path failed" >&2
		return 1
	}
	printf '%s' "$_reply" | sed -n 's/.*"csrf_token":"\([0-9a-f]*\)".*/\1/p'
}
