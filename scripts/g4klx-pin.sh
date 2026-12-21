#!/bin/sh
# The prebuilt G4KLX artifact image and its pin in the Dockerfile (#255).
#
# The artifact (ghcr.io/gx1400/ferrospot-g4klx) holds the programs the
# Dockerfile's g4klx-source stage builds. Its tag is a hash of every input of
# that build, so a tag never names two different builds:
#   - the upstream/ submodule commits and .gitmodules,
#   - container/build-g4klx.sh and container/oled/,
#   - the Dockerfile's xx stage line and its g4klx-source stage (base image
#     digest, build packages, build steps), comments and blank lines left out.
# The Dockerfile pins it as
#   ARG G4KLX_IMAGE=ghcr.io/gx1400/ferrospot-g4klx:<hash>@sha256:<digest>
#
# Usage (from the repo root):
#   g4klx-pin.sh hash      print the tag hash of the current inputs
#   g4klx-pin.sh pinned    print the pinned "<tag> <digest>" (or "<tag> -")
#   g4klx-pin.sh check     exit 0 if the pin matches the inputs; 1 if it does
#                          not and the artifact for the inputs is published
#                          (run `update`); 3 if it does not and that artifact
#                          is not published yet (main's g4klx.yml builds it
#                          after the merge; builds use the source until then)
#   g4klx-pin.sh update    pin the published artifact of the current inputs
#   g4klx-pin.sh select    for CI: print "from=prebuilt" after verifying the
#                          pinned artifact's attestation, or "from=source"
#                          when the pin is stale; plus "inputs=<hash>"
#   g4klx-pin.sh digest <tag>   print the digest of a published tag (exit 1
#                          if there is none)
# Env: GHCR_TOKEN (optional; else anonymous, the package is public),
#      GH_TOKEN for `select` (gh attestation verify).
set -eu

IMAGE_REPO=gx1400/ferrospot-g4klx
IMAGE=ghcr.io/$IMAGE_REPO
REPO=gx1400/FerroSpot
WORKFLOW=$REPO/.github/workflows/g4klx.yml
DOCKERFILE=${G4KLX_DOCKERFILE:-Dockerfile}

die() {
	echo "g4klx-pin.sh: $*" >&2
	exit 2
}

sha256() { sha256sum | cut -d' ' -f1; }

inputs() {
	echo "g4klx-inputs v1"
	status=$(git submodule status -- upstream) || die "git submodule status failed"
	[ -n "$status" ] || die "no submodules under upstream/"
	# "<prefix><sha> <path> (<describe>)": keep sha and path only.
	printf '%s\n' "$status" | while read -r sha path _; do
		printf 'submodule %s %s\n' "${sha#[-+U ]}" "$path"
	done | LC_ALL=C sort
	[ -f .gitmodules ] && printf 'gitmodules %s\n' "$(sha256 <.gitmodules)"
	find container/build-g4klx.sh container/oled container/m17 -type f | LC_ALL=C sort | while read -r f; do
		printf 'file %s %s\n' "$f" "$(sha256 <"$f")"
	done
	[ -f "$DOCKERFILE" ] || die "$DOCKERFILE not found"
	awk '
		/^FROM / { in_stage = ($0 ~ / AS g4klx-source$/) }
		/^FROM / && / AS xx$/ { print; next }
		/^FROM / && / AS go$/ { print; next }
		in_stage && !/^[[:space:]]*(#|$)/ { print }
	' "$DOCKERFILE"
}

inputs_hash() {
	block=$(inputs)
	printf '%s\n' "$block" | grep -q ' AS g4klx-source$' || die "no g4klx-source stage in $DOCKERFILE"
	printf '%s\n' "$block" | grep -q ' AS xx$' || die "no xx stage in $DOCKERFILE"
	printf '%s\n' "$block" | sha256 | cut -c1-24
}

# pinned: "<tag> <digest>" from the ARG line, digest "-" if absent.
pinned() {
	line=$(grep -E "^ARG G4KLX_IMAGE=" "$DOCKERFILE") || die "no ARG G4KLX_IMAGE line in $DOCKERFILE"
	ref=${line#ARG G4KLX_IMAGE=}
	case "$ref" in
	"$IMAGE":*) ;;
	*) die "G4KLX_IMAGE is not $IMAGE: $ref" ;;
	esac
	rest=${ref#"$IMAGE":}
	tag=${rest%%@*}
	digest=-
	case "$rest" in *@*) digest=${rest#*@} ;; esac
	printf '%s %s\n' "$tag" "$digest"
}

# digest <tag>: the manifest digest of a published tag, from GHCR. Returns 1
# if the tag is not published (GHCR also answers 401/403 for a package that
# does not exist yet, or that is private, to an anonymous client).
digest() {
	tag=$1
	set -- -sS -w '\nhttp_code=%{http_code}\n'
	[ -z "${GHCR_TOKEN:-}" ] || set -- "$@" -u "token:$GHCR_TOKEN"
	answer=$(curl "$@" "https://ghcr.io/token?scope=repository:$IMAGE_REPO:pull") ||
		die "GHCR token request failed"
	code=$(printf '%s\n' "$answer" | sed -n 's/^http_code=//p')
	case "$code" in
	200) ;;
	401 | 403)
		echo "g4klx-pin.sh: $IMAGE not found (or not public)" >&2
		return 1
		;;
	*) die "GHCR token request answered $code" ;;
	esac
	tok=$(printf '%s\n' "$answer" | sed -n 's/.*"token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
	[ -n "$tok" ] || die "no token in GHCR's answer"
	headers=$(curl -sS -o /dev/null -D - -w 'http_code=%{http_code}\n' \
		-H "Authorization: Bearer $tok" \
		-H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json' \
		-I "https://ghcr.io/v2/$IMAGE_REPO/manifests/$tag") || die "GHCR manifest request failed"
	code=$(printf '%s\n' "$headers" | sed -n 's/^http_code=//p')
	case "$code" in
	200) ;;
	401 | 403 | 404)
		echo "g4klx-pin.sh: $IMAGE:$tag not found (or not public)" >&2
		return 1
		;;
	*) die "GHCR answered $code for $IMAGE:$tag" ;;
	esac
	d=$(printf '%s\n' "$headers" | tr -d '\r' | sed -n 's/^[Dd]ocker-[Cc]ontent-[Dd]igest:[[:space:]]*//p')
	case "$d" in
	sha256:????????????????????????????????????????????????????????????????) printf '%s\n' "$d" ;;
	*) die "unexpected digest '$d' for $IMAGE:$tag" ;;
	esac
}

check() {
	want=$(inputs_hash)
	# shellcheck disable=SC2046 # "<tag> <digest>" into $1 $2
	set -- $(pinned)
	if [ "$1" = "$want" ] && [ "$2" != - ]; then
		echo "G4KLX pin matches the inputs: $IMAGE:$1@$2"
		return 0
	fi
	if digest "$want" >/dev/null; then
		echo "G4KLX pin is stale: inputs are $want, pinned $1. The artifact is published; run scripts/g4klx-pin.sh update and commit the Dockerfile." >&2
		return 1
	fi
	echo "G4KLX pin is stale: inputs are $want, pinned $1. No artifact for $want yet (g4klx.yml builds it on main after the merge); builds compile G4KLX from source until the pin is updated." >&2
	return 3
}

update() {
	want=$(inputs_hash)
	d=$(digest "$want") || die "$IMAGE:$want is not published yet (g4klx.yml on main builds it)"
	tmp=$(mktemp)
	awk -v ref="$IMAGE:$want@$d" '
		/^ARG G4KLX_IMAGE=/ { print "ARG G4KLX_IMAGE=" ref; done = 1; next }
		{ print }
		END { if (!done) exit 1 }
	' "$DOCKERFILE" >"$tmp" || {
		rm -f "$tmp"
		die "no ARG G4KLX_IMAGE line in $DOCKERFILE"
	}
	cat "$tmp" >"$DOCKERFILE"
	rm -f "$tmp"
	echo "pinned $IMAGE:$want@$d"
}

select_from() {
	want=$(inputs_hash)
	# shellcheck disable=SC2046 # "<tag> <digest>" into $1 $2
	set -- $(pinned)
	if [ "$1" != "$want" ] || [ "$2" = - ]; then
		echo "::warning::G4KLX pin is stale (inputs $want, pinned $1): building G4KLX from source." >&2
		echo "from=source"
		echo "inputs=$want"
		return 0
	fi
	# The pinned digest must carry a provenance attestation from g4klx.yml,
	# run on main of this repo, on a GitHub-hosted runner.
	gh attestation verify "oci://$IMAGE@$2" --repo "$REPO" \
		--signer-workflow "$WORKFLOW" --source-ref refs/heads/main \
		--deny-self-hosted-runners >&2 ||
		die "attestation check failed for $IMAGE@$2"
	echo "Verified the attestation of $IMAGE:$1@$2" >&2
	echo "from=prebuilt"
	echo "inputs=$want"
}

cmd=${1:-}
case "$cmd" in
hash) inputs_hash ;;
pinned) pinned ;;
check) check ;;
update) update ;;
select) select_from ;;
digest)
	[ $# -eq 2 ] || die "usage: g4klx-pin.sh digest <tag>"
	digest "$2"
	;;
*)
	echo "usage: g4klx-pin.sh hash|pinned|check|update|select|digest <tag>" >&2
	exit 2
	;;
esac
