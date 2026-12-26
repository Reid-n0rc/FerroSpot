# When and from what the screenshots were captured

One file per change that captures screenshots (#816). The log from before
then is [`history.md`](history.md).

A PR that refreshes or adds screenshots adds its own entry here:
`<YYYY-MM-DD>-<topic>.md`, with a topic in lowercase letters, digits and
hyphens (for example `2026-12-26-426-b3-grid-drag.md`). The entry says what
was captured, from which build and image, and how (viewport, theme, axe
result), as the entries in `history.md` do. Don't edit other PRs' entries.
Two PRs then add two different files, so they don't conflict.
`scripts/screenshots.sh` writes an entry of its own with the image and commit,
for you to add to.

`scripts/captured.sh` builds `img/screenshots/CAPTURED.md` from these files,
newest first, for reading in one piece. It isn't committed.
`scripts/captured.sh --check` checks the entries' names and contents, and CI
runs it through `scripts/shell-tests.sh`.
