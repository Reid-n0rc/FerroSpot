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
- [ ] No sideways scrolling at 360 px

## Accessibility (critical for any UI change; decision 54)

<!-- N/A only when the PR changes no UI. A failing item blocks the merge like a failing test. -->

- [ ] Every new control, link, landmark and dialog has an accessible name that contains its visible text (icon-only buttons: `aria-label`); form fields have labels and their errors are announced
- [ ] Every new image or icon has alt text, or is marked decorative (`alt=""` / `aria-hidden="true"`)
- [ ] Contrast meets WCAG 2.2 AA in **both themes**: 4.5:1 text, 3:1 large text, icons, borders and focus rings; no state shown by colour alone
- [ ] Works with the keyboard alone (no traps, logical order, visible focus); touch targets at least 24 px (44 px for primary actions)
- [ ] Live updates are announced politely, not on every tick; motion respects `prefers-reduced-motion`
- [ ] Checked with a screen reader (which one) and the UX suite's axe tests pass with no new `AXE_GAPS` entry
- [ ] UX suite passes (`scripts/ux-test.sh <image>`); any budget change agreed with the maintainer and recorded in `docs/decisions/` (`docs/decisions.md` is the index)
- [ ] Anything not tried on a real Pi is marked **untested** (NFR-10)
