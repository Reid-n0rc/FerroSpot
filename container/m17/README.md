# m17-gateway's Go modules

`go.mod` and `go.sum` here replace those of the pinned `upstream/m17`
submodule (jancona/m17) when the image builds m17-gateway (see the
Dockerfile's `go` and `g4klx-source` stages). They are upstream's files with
security fixes in its dependencies that upstream has not taken yet:

| Module | Upstream | Here | Why |
| --- | --- | --- | --- |
| `golang.org/x/net` | v0.60.0 | v0.64.0 | GO-2026-7051 (High), fixed in v0.64.0; flagged by the image's Grype scan (#398) |

`go get` pulled `golang.org/x/sys`, `x/crypto`, `x/sync` and `x/text` up to
the versions x/net v0.64.0 needs. Every hash in `go.sum` was checked against
sum.golang.org when the files were made.

**Regenerate** whenever the submodule moves (the build reads only these
files, so an upstream go.mod change is otherwise ignored), and drop a row once
upstream requires the fixed version:

```sh
cp upstream/m17/go.mod upstream/m17/go.sum container/m17/
podman run --rm -v "$PWD/container/m17:/m17:Z" -w /m17 \
  docker.io/library/golang:<the Dockerfile's go stage tag@digest> \
  env GOTOOLCHAIN=local go get golang.org/x/net@v0.64.0
```

Both files are inputs of the G4KLX artifact's tag hash
(`scripts/g4klx-pin.sh`), so a change here rebuilds the artifact.
