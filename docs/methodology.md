# Development methodology

How work on FerroSpot is planned, built, tested and reviewed. Agents follow
the same rules ([`AGENTS.md`](../AGENTS.md)).

## Tracking: GitHub Issues

All features, bugs and development tasks are tracked as
[GitHub issues](https://github.com/gx1400/FerroSpot/issues), not in side notes.

- **Milestones = roadmap phases** (`Phase 1` … `Phase 4`, from the README).
  Every feature issue belongs to one.
- **Labels**: type (`enhancement`, `bug`, `documentation`), area
  (`area: backend`, `area: web`, `area: container`, `area: ci`), `hardware`
  for anything needing a real radio, `decision` for open design questions.
- An issue says what and why, references requirement IDs
  ([requirements](requirements.md), e.g. FR-7) and lists acceptance criteria.
- One PR per issue where practical; the PR says `Closes #N`.
- Open design questions are `decision` issues. Once the maintainer agrees, the
  outcome and its reason are recorded in [decisions](decisions.md) and the
  issue closes.

## Branches and reviews

- Work on a branch, open a PR against `main`; only the
  maintainer merges.
- Keep PRs focused. Upstream submodule bumps go in their own PR with a summary
  of the upstream diff (config-key renames break the INI renderers).

## Quality gates (before every push)

- Rust: `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`.
- Web (`web/`): `npm run lint`, `npm run typecheck`, `npm test`.
- `gitleaks dir .` is clean.
- CI repeats all of this plus cargo-deny, npm audit, actionlint, hadolint,
  shellcheck and an image build with `scripts/smoke-test.sh`. `CI OK` must pass.

## Testing strategy

| Level | What | Where |
|---|---|---|
| Unit | Config model, validation rules, INI escaping | `crates/ferrospot-config` |
| Golden files | Rendered INI compared to checked-in files; regenerate with `UPDATE_GOLDEN=1 cargo test` and review the diff | `crates/ferrospot-config` |
| API | Route behaviour (status codes, error shapes) | `crates/ferrospot` |
| UI | Component tests (vitest + Testing Library) | `web/src` |
| Image | Starts, API answers, UI served, services run as non-root, clean stop | `scripts/smoke-test.sh` |
| Simulation | MQTT replay, fake modem, audio; real-hardware captures as fixtures *(planned, decision 8)* | — |
| Hardware | Manual runs on the target board; results recorded in the issue. Untested hardware is labelled "untested". | — |

## UI screenshots for review

Screenshots of every UI page, at desktop and phone size, live in
[`img/screenshots/`](../img/screenshots/) so the UI can be reviewed without
running it.

- Refresh them in **every PR that changes the UI**:
  `scripts/screenshots.sh <image>` (build the image first, e.g.
  `podman build -t ferrospot:dev .`). Add new pages to `PAGES` in the script.
- They are captured with the example config (`examples/ferrospot.toml`), so
  they show no personal data.
- The PR diff shows old and new images side by side; feedback goes in the PR or
  in an issue that links the screenshot.

## Rules that shape every change

- **Clean room**: the WPSD Palisade RE notes give facts and feature ideas only;
  classic WPSD sources give data sources, file formats and API shapes. Never
  copy, paraphrase or translate code from either.
- **No vendor proxy**: fetch every external source from its upstream, URL in config.
- **Security**: no secrets in git, INI files, logs or exports; image stays
  non-root without `--privileged`.
- **Pinning**: base images by tag + digest, Actions by commit SHA, G4KLX by
  submodule commit. Dependabot proposes updates; they go through the same review.

## Documentation

- [`docs/`](README.md) holds requirements, architecture, decisions,
  methodology and host prep. Update the relevant doc in the same PR as the
  change it describes (e.g. a new endpoint updates [architecture](architecture.md),
  finishing a requirement updates its status in [requirements](requirements.md)).
