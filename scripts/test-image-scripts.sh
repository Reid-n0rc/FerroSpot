#!/bin/sh
# Tests for the scripts the image workflow's scan and publish jobs run:
# image-platforms.sh, check-cargo-crates.sh, image-scan.sh and image-tag.sh.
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

if [ "$failures" -ne 0 ]; then
	echo "$failures test(s) failed" >&2
	exit 1
fi
echo "all image script tests passed"
