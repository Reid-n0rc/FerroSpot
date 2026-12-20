#!/bin/sh
# Tests for the scripts the image workflow's scan and publish jobs run:
# image-platforms.sh, check-cargo-crates.sh, image-scan.sh, image-tag.sh, and
# g4klx-pin.sh (stub git, curl and gh).
# `docker` and `grype` are replaced by stubs, so no daemon or registry is
# needed. Needs jq.
# Run from the repo root: scripts/test-image-scripts.sh
set -eu

here=$(cd "$(dirname "$0")" && pwd)
data="$here/testdata/image"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0

pass() {
	echo "ok   $1"
}
fail() {
	echo "FAIL $1" >&2
	failures=$((failures + 1))
}
# expect_fail <name> <command>...: the command must exit non-zero.
expect_fail() {
	name=$1
	shift
	if "$@" > "$tmp/out" 2> "$tmp/err"; then
		fail "$name (succeeded)"
	else
		pass "$name"
		# Show why it failed, to tell the intended failure from another one.
		sed 's/^/     /' "$tmp/err"
	fi
}

d() {
	printf 'sha256:'
	i=0
	while [ "$i" -lt 64 ]; do
		printf '%s' "$1"
		i=$((i + 1))
	done
}

# --- image-platforms.sh -------------------------------------------------------
if "$here/image-platforms.sh" "$data/index.json" 3 > "$tmp/out"; then
	tab=$(printf '\t')
	expected="$(d 1)${tab}linux/amd64
$(d 2)${tab}linux/arm64
$(d 3)${tab}linux/arm/v7"
	if [ "$(cat "$tmp/out")" = "$expected" ]; then
		pass "platforms: three images, attestations skipped, variant kept"
	else
		fail "platforms: unexpected output: $(cat "$tmp/out")"
	fi
else
	fail "platforms: rejected a valid index"
fi
expect_fail "platforms: wrong count fails" "$here/image-platforms.sh" "$data/index.json" 4
jq 'del(.manifests[2])' "$data/index.json" > "$tmp/two.json"
expect_fail "platforms: a missing platform fails" "$here/image-platforms.sh" "$tmp/two.json" 3
jq '.manifests = [.manifests[] | select(.platform.os == "unknown")]' "$data/index.json" > "$tmp/none.json"
expect_fail "platforms: attestations only fails" "$here/image-platforms.sh" "$tmp/none.json" 3
expect_fail "platforms: usage error" "$here/image-platforms.sh" "$data/index.json"

# --- check-cargo-crates.sh ----------------------------------------------------
if "$here/check-cargo-crates.sh" "$data/grype.cdx.json" axum tokio rumqttc > "$tmp/out"; then
	if [ "$(wc -l < "$tmp/out" | tr -d ' ')" = 4 ] && ! grep -q 'pkg:deb' "$tmp/out"; then
		pass "crates: lists unique cargo purls only"
	else
		fail "crates: unexpected output: $(cat "$tmp/out")"
	fi
else
	fail "crates: rejected a report with every crate"
fi
jq '.components |= map(select(.name != "axum"))' "$data/grype.cdx.json" > "$tmp/no-axum.json"
expect_fail "crates: axum-core does not count as axum" \
	"$here/check-cargo-crates.sh" "$tmp/no-axum.json" axum tokio rumqttc
jq '.components |= map(select((.purl // "") | startswith("pkg:cargo/") | not))' \
	"$data/grype.cdx.json" > "$tmp/no-cargo.json"
expect_fail "crates: no Rust crates fails" "$here/check-cargo-crates.sh" "$tmp/no-cargo.json" axum
echo '{"bomFormat":"CycloneDX"}' > "$tmp/empty.json"
expect_fail "crates: report without components fails" "$here/check-cargo-crates.sh" "$tmp/empty.json" axum
expect_fail "crates: usage error" "$here/check-cargo-crates.sh" "$data/grype.cdx.json"

# --- image-tag.sh -------------------------------------------------------------
# Stub docker: logs its arguments; `inspect` answers with $STUB_DIGEST, or
# with another digest for the tag named in $STUB_BAD_TAG.
mkdir "$tmp/bin"
cat > "$tmp/bin/docker" <<'STUB'
#!/bin/sh
printf '%s\n' "$*" >> "$STUB_LOG"
if [ "$2 $3" = "imagetools inspect" ]; then
	if [ "$4" = "${STUB_BAD_TAG:-}" ]; then
		echo '{"digest":"sha256:other"}'
	else
		printf '{"digest":"%s"}\n' "$STUB_DIGEST"
	fi
fi
STUB
chmod 0755 "$tmp/bin/docker"
image=ghcr.io/example/ferrospot
digest=$(d f)
tags="$image:main

$image:sha-abc1234"
run_tag() {
	: > "$tmp/log"
	printf '%s\n' "$1" | PATH="$tmp/bin:$PATH" STUB_LOG="$tmp/log" STUB_DIGEST="$digest" \
		STUB_BAD_TAG="${2:-}" "$here/image-tag.sh" "$image" "$digest"
}

if run_tag "$tags" > /dev/null 2> "$tmp/err"; then
	expected="buildx imagetools create -t $image:main -t $image:sha-abc1234 $image@$digest
buildx imagetools inspect $image:main --format {{json .Manifest}}
buildx imagetools inspect $image:sha-abc1234 --format {{json .Manifest}}"
	if [ "$(cat "$tmp/log")" = "$expected" ]; then
		pass "tag: tags the scanned digest and checks every tag, blank lines skipped"
	else
		fail "tag: unexpected docker calls: $(cat "$tmp/log")"
	fi
else
	fail "tag: failed on matching digests: $(cat "$tmp/err")"
fi
expect_fail "tag: a tag on another digest fails" run_tag "$tags" "$image:sha-abc1234"
expect_fail "tag: no tags fails" run_tag ""
if ! run_tag "" > /dev/null 2>&1 && [ ! -s "$tmp/log" ]; then
	pass "tag: no tags pushes nothing"
else
	fail "tag: no tags still called docker"
fi
expect_fail "tag: usage error" "$here/image-tag.sh" "$image" < /dev/null

# --- image-scan.sh ------------------------------------------------------------
# Stub grype: logs its arguments, fails for the digest in $STUB_FAIL_DIGEST.
cat > "$tmp/bin/grype" <<'STUB'
#!/bin/sh
printf '%s\n' "$*" >> "$STUB_LOG"
case "$1" in
*"@${STUB_FAIL_DIGEST:-none}") exit 1 ;;
esac
STUB
chmod 0755 "$tmp/bin/grype"
"$here/image-platforms.sh" "$data/index.json" 3 > "$tmp/platforms.tsv"
run_scan() {
	: > "$tmp/log"
	STUB_LOG="$tmp/log" STUB_FAIL_DIGEST="${1:-}" "$here/image-scan.sh" "$tmp/bin/grype" "$image"
}

if run_scan < "$tmp/platforms.tsv" > /dev/null 2> "$tmp/err"; then
	expected="registry:$image@$(d 1) --platform linux/amd64 --only-fixed --fail-on high
registry:$image@$(d 2) --platform linux/arm64 --only-fixed --fail-on high
registry:$image@$(d 3) --platform linux/arm/v7 --only-fixed --fail-on high"
	if [ "$(cat "$tmp/log")" = "$expected" ]; then
		pass "scan: every platform scanned by digest with the gate policy"
	else
		fail "scan: unexpected grype calls: $(cat "$tmp/log")"
	fi
else
	fail "scan: failed with clean images: $(cat "$tmp/err")"
fi
expect_fail "scan: a failing platform fails" run_scan "$(d 2)" < "$tmp/platforms.tsv"
if [ "$(wc -l < "$tmp/log" | tr -d ' ')" = 2 ]; then
	pass "scan: stops at the first failing platform"
else
	fail "scan: kept scanning after a failure: $(cat "$tmp/log")"
fi
expect_fail "scan: no platforms fails" run_scan < /dev/null
printf '%s\n' "$(d 1)" > "$tmp/bad.tsv"
expect_fail "scan: a line without a platform fails" run_scan < "$tmp/bad.tsv"
expect_fail "scan: usage error" "$here/image-scan.sh" "$tmp/bin/grype" < /dev/null

# --- g4klx-pin.sh ---------------------------------------------------------------
# A fixture repo with stub git (submodule status), curl (GHCR) and gh
# (attestation verify).
fx="$tmp/g4klx"
mkdir -p "$fx/container/oled" "$fx/bin"
printf '#!/bin/sh\necho build\n' > "$fx/container/build-g4klx.sh"
printf 'int shim;\n' > "$fx/container/oled/shim.c"
printf '[submodule "upstream/MMDVMHost"]\n' > "$fx/.gitmodules"
write_dockerfile() {
	cat > "$fx/Dockerfile" <<EOF
ARG G4KLX_FROM=prebuilt
ARG G4KLX_IMAGE=${1}
FROM --platform=\$BUILDPLATFORM docker.io/tonistiigi/xx:1@sha256:aa AS xx
FROM --platform=\$BUILDPLATFORM docker.io/library/node:1@sha256:bb AS web
RUN npm ci
FROM --platform=\$BUILDPLATFORM docker.io/library/debian:1@sha256:cc AS g4klx-source
# a comment
RUN apt-get install -y ${2:-clang}

COPY upstream /src
FROM scratch AS g4klx-artifact
EOF
}
cat > "$fx/bin/git" <<'STUB'
#!/bin/sh
[ "$1 $2" = "submodule status" ] || exit 9
printf ' %s upstream/MMDVMHost (v1.0-1-gabc)\n+%s upstream/DMRGateway\n' "${SUB1:-1111111111111111111111111111111111111111}" 2222222222222222222222222222222222222222
STUB
cat > "$fx/bin/curl" <<'STUB'
#!/bin/sh
for a in "$@"; do url=$a; done
case "$url" in
*/token*) printf '{"token":"t0k"}\nhttp_code=%s\n' "${TOKEN_CODE:-200}" ;;
*/manifests/*)
	printf 'HTTP/2 %s\r\ndocker-content-digest: %s\r\n\r\nhttp_code=%s\n' \
		"${MANIFEST_CODE:-200}" "${STUB_DIGEST:-}" "${MANIFEST_CODE:-200}"
	echo "${url##*/}" >> "$CURL_LOG"
	;;
*) exit 7 ;;
esac
STUB
cat > "$fx/bin/gh" <<'STUB'
#!/bin/sh
printf '%s\n' "$*" >> "$GH_LOG"
exit "${GH_RC:-0}"
STUB
chmod 0755 "$fx/bin/git" "$fx/bin/curl" "$fx/bin/gh"
pin() {
	(cd "$fx" && PATH="$fx/bin:$PATH" CURL_LOG="$tmp/curl.log" GH_LOG="$tmp/gh.log" "$here/g4klx-pin.sh" "$@")
}

write_dockerfile ghcr.io/gx1400/ferrospot-g4klx:unpublished
h0=$(pin hash)
case "$h0" in
[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]) pass "pin: hash is 24 hex digits" ;;
*) fail "pin: unexpected hash '$h0'" ;;
esac
if [ "$(pin hash)" = "$h0" ]; then pass "pin: hash is stable"; else fail "pin: hash changed between runs"; fi
hash_differs() {
	name=$1
	h=$(pin hash)
	if [ "$h" != "$h0" ]; then pass "pin: $name changes the hash"; else fail "pin: $name keeps the hash"; fi
}
hash_same() {
	name=$1
	h=$(pin hash)
	if [ "$h" = "$h0" ]; then pass "pin: $name keeps the hash"; else fail "pin: $name changes the hash"; fi
}
h=$(cd "$fx" && SUB1=3333333333333333333333333333333333333333 PATH="$fx/bin:$PATH" "$here/g4klx-pin.sh" hash)
if [ "$h" != "$h0" ]; then pass "pin: a submodule bump changes the hash"; else fail "pin: a submodule bump keeps the hash"; fi
printf '# changed\n' >> "$fx/container/build-g4klx.sh"; hash_differs "build-g4klx.sh"
printf '#!/bin/sh\necho build\n' > "$fx/container/build-g4klx.sh"; hash_same "restoring build-g4klx.sh"
printf 'int more;\n' > "$fx/container/oled/new.c"; hash_differs "a new oled file"
rm -f "$fx/container/oled/new.c"
write_dockerfile ghcr.io/gx1400/ferrospot-g4klx:unpublished clang-19; hash_differs "a build package"
write_dockerfile ghcr.io/gx1400/ferrospot-g4klx:other; hash_same "the pin line"
sed 's/# a comment/# another comment/; s/npm ci/npm install/' "$fx/Dockerfile" > "$tmp/df" && cat "$tmp/df" > "$fx/Dockerfile"
hash_same "a comment or another stage"
sed 's/sha256:aa AS xx/sha256:ab AS xx/' "$fx/Dockerfile" > "$tmp/df" && cat "$tmp/df" > "$fx/Dockerfile"
hash_differs "the xx image"

dg=$(d 7)
write_dockerfile "ghcr.io/gx1400/ferrospot-g4klx:$h0@$dg"
if [ "$(pin pinned)" = "$h0 $dg" ]; then pass "pin: pinned tag and digest"; else fail "pin: pinned printed '$(pin pinned)'"; fi
if pin check > /dev/null 2>&1; then pass "pin: check passes when the pin matches"; else fail "pin: check fails on a matching pin"; fi
: > "$tmp/gh.log"
if out=$(pin select 2> "$tmp/err") && [ "$out" = "from=prebuilt
inputs=$h0" ]; then
	pass "pin: select uses the verified artifact"
else
	fail "pin: select printed '$out': $(cat "$tmp/err")"
fi
expected="attestation verify oci://ghcr.io/gx1400/ferrospot-g4klx@$dg --repo gx1400/FerroSpot --signer-workflow gx1400/FerroSpot/.github/workflows/g4klx.yml --source-ref refs/heads/main --deny-self-hosted-runners"
if [ "$(cat "$tmp/gh.log")" = "$expected" ]; then pass "pin: select verifies signer workflow and ref"; else fail "pin: gh called as '$(cat "$tmp/gh.log")'"; fi
GH_RC=1 expect_fail "pin: select fails when the attestation does not verify" pin select

write_dockerfile "ghcr.io/gx1400/ferrospot-g4klx:0000@$dg"
if out=$(pin select 2> /dev/null) && [ "$out" = "from=source
inputs=$h0" ]; then pass "pin: select builds from source when stale"; else fail "pin: stale select printed '$out'"; fi
set +e
STUB_DIGEST=$(d 8) pin check > /dev/null 2>&1; rc=$?
TOKEN_CODE=403 pin check > /dev/null 2>&1; rc3=$?
MANIFEST_CODE=404 pin check > /dev/null 2>&1; rc4=$?
MANIFEST_CODE=500 pin check > /dev/null 2>&1; rc5=$?
set -e
if [ "$rc" = 1 ]; then pass "pin: stale + published fails (1)"; else fail "pin: stale + published exited $rc"; fi
if [ "$rc3" = 3 ]; then pass "pin: stale + unpublished package passes with a warning (3)"; else fail "pin: unpublished package exited $rc3"; fi
if [ "$rc4" = 3 ]; then pass "pin: stale + unpublished tag passes with a warning (3)"; else fail "pin: unpublished tag exited $rc4"; fi
if [ "$rc5" = 2 ]; then pass "pin: a registry error is an error (2)"; else fail "pin: registry error exited $rc5"; fi
: > "$tmp/curl.log"
if STUB_DIGEST=$(d 9) pin update > /dev/null 2>&1 && [ "$(pin pinned)" = "$h0 $(d 9)" ]; then
	pass "pin: update pins the published digest"
else
	fail "pin: update left '$(pin pinned)'"
fi
if [ "$(cat "$tmp/curl.log")" = "$h0" ]; then pass "pin: update looked up the current hash"; else fail "pin: looked up '$(cat "$tmp/curl.log")'"; fi
STUB_DIGEST=bogus expect_fail "pin: update refuses a malformed digest" pin update
MANIFEST_CODE=404 expect_fail "pin: update fails when not published" pin update
expect_fail "pin: usage error" pin nonsense

if [ "$failures" -ne 0 ]; then
	echo "$failures test(s) failed" >&2
	exit 1
fi
echo "all image script tests passed"
