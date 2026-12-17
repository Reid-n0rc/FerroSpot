## Summary

<!-- What changed and why. Reference the issue being resolved. -->

Closes #

## Attribution

- **Operator:** @
- **Agent:** <!-- e.g. Claude Code, Codex, Hermes, Antigravity, or human -->

## Verification & quality gates

- [ ] `cargo fmt --all --check`
- [ ] `cargo clippy --workspace --all-targets -- -D warnings`
- [ ] `cargo test --workspace`
- [ ] `web/`: `npm run lint`, `npm run typecheck`, `npm test`
- [ ] `gitleaks dir .` is clean (no secrets in git, INI files, logs, or exports)

## Docs, UI & policy checks

- [ ] Relevant `docs/` updated in this PR (or N/A)
- [ ] UI screenshots refreshed with `scripts/screenshots.sh <image>` (or N/A — no UI change)
- [ ] Clean-room & no-vendor-proxy rules followed (`AGENTS.md`)
- [ ] Any hardware-untested behaviour is labelled `untested` (or N/A)
