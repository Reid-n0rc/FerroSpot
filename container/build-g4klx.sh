#!/bin/sh
# Cross-compile the pinned G4KLX programs inside the Dockerfile `g4klx` stage.
# Usage: build-g4klx.sh <src-dir> <out-dir>
# Env: MMDVMHOST_REF, DMRGATEWAY_REF, YSFCLIENTS_REF = submodule commits
#      (the build context has no .git, so upstream's git-describe step can't run).
set -eu

src=$1
out=$2

build() {
	dir=$1 ref=$2 bin=$3
	printf 'const char *gitversion = "%s";\n' "$ref" >"$src/$dir/GitVersion.h"
	# -o GitVersion.h: keep our header; upstream regenerates it as all zeros.
	make -C "$src/$dir" -j"$(nproc)" -o GitVersion.h CC=xx-clang CXX=xx-clang++
	xx-verify "$src/$dir/$bin"
	install -D -m 0755 "$src/$dir/$bin" "$out/usr/local/bin/$bin"
}

build MMDVMHost "${MMDVMHOST_REF:-unknown}" MMDVM-Host
build DMRGateway "${DMRGATEWAY_REF:-unknown}" DMRGateway
build YSFClients/YSFGateway "${YSFCLIENTS_REF:-unknown}" YSFGateway
