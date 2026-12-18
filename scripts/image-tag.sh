#!/bin/sh
# usage: image-tag.sh <image> <digest> < tags
# Points every tag (one per line on stdin, blank lines ignored) at
# <image>@<digest>, then checks that each tag resolves to that digest. With one
# source and no annotations, `docker buildx imagetools create` pushes the
# index bytes unchanged, so the tags get exactly the digest that was scanned.
set -euf

if [ $# -ne 2 ]; then
	echo "usage: image-tag.sh <image> <digest> < tags" >&2
	exit 2
fi
image=$1
digest=$2
tags=$(cat)

set --
while IFS= read -r tag; do
	if [ -n "$tag" ]; then
		set -- "$@" -t "$tag"
	fi
done <<TAGS
$tags
TAGS
if [ $# -eq 0 ]; then
	echo "image-tag.sh: no tags given" >&2
	exit 1
fi

docker buildx imagetools create "$@" "${image}@${digest}"

while IFS= read -r tag; do
	[ -n "$tag" ] || continue
	got=$(docker buildx imagetools inspect "$tag" --format '{{json .Manifest}}' | jq -r .digest)
	if [ "$got" != "$digest" ]; then
		echo "image-tag.sh: ${tag} points at ${got}, not the scanned ${digest}" >&2
		exit 1
	fi
done <<TAGS
$tags
TAGS
