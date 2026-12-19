## Summary

<!-- What changed and why. Reference the issue being resolved. -->

Closes #

## Attribution

- **Operator:** @
- **Agent:** <!-- e.g. Claude Code, Codex, Hermes, Antigravity, or human -->
- **Model:** <!-- e.g. Claude Opus 4.6, Gemini 4 Neon (High), GPT-5, or N/A -->

## Verification & quality gates

- [ ] `cargo fmt --all --check`
- [ ] `cargo clippy --workspace --all-targets -- -D warnings`
- [ ] `cargo test --workspace`
- [ ] `web/`: `npm run lint`, `npm run typecheck`, `npm test`
- [ ] `gitleaks dir .` is clean (no secrets in git, INI files, logs, or exports)

## Docs, UI & policy checks

- [ ] Relevant `docs/` updated in this PR (or N/A)
- [ ] `docs/quick-start.md` updated if install, first start, config keys or troubleshooting changed (or N/A)
- [ ] UI screenshots refreshed with `scripts/screenshots.sh <image>` (or N/A — no UI change)
- [ ] Clean-room & no-vendor-proxy rules followed (`AGENTS.md`)
- [ ] Any behaviour not tried on real hardware is marked **untested** in this description and the docs (or N/A)

## User experience and Pi impact

<!-- NFR-1, NFR-11 (docs/requirements.md). Say N/A where a line does not apply, with a word why. -->

- **Requirement IDs** this PR implements or affects (`FR-N`, `NFR-N`):
- **What users see or do differently:** <!-- which flow you tried, from first start to the result -->
- **Screenshots:** before and after, desktop and phone (`scripts/screenshots.sh <image>`), or N/A
- **Effect on the floor board (Pi Zero 2 W, 512 MB):** memory, CPU, image size, web bundle size and SD-card writes, measured or estimated, with how
- [ ] **Headless:** can this be done entirely from another device, in a browser, with no screen, keyboard or shell on the Pi?
- [ ] New or changed messages are plain language, say what happened and what to do next, and show no internal paths, status codes or stack traces (row added to `web/src/messages.test.ts`)
- [ ] Works with the keyboard alone, with visible focus; checked with a screen reader; no sideways scrolling at 360 px
- [ ] UX suite passes (`scripts/ux-test.sh <image>`); any budget change agreed with the maintainer and recorded in `docs/decisions.md`
- [ ] Anything not tried on a real Pi is marked **untested** (NFR-10)
