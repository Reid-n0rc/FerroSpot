# AGENTS.md: rules for agents (Hermes, Claude Code, Codex) in this repo

- **Never push to `main` and never merge.** Work on a branch, open a PR against `main`; the maintainer merges.
- **Clean room.** The WPSD Palisade reverse-engineering notes (`gx1400/hamradio_dashboard_re`) may be used for facts, workflows and feature ideas only. Never copy, paraphrase or translate its code or decompiled output. Classic WPSD sources (GPLv2/v3) may be read for data sources, file formats and network API shapes, but don't copy their code either.
- **No vendor proxy.** Every external data source (host files, ID databases, network APIs) is fetched directly from its upstream, with the URL in config and user-overridable. No phone-home.
- **Tracking:** features, bugs and tasks are GitHub issues with a phase milestone and labels; reference them in PRs (`Closes #N`). Don't track work in side notes. See `docs/methodology.md`.
- **Docs:** `docs/` (requirements, architecture, decisions, methodology, host prep) is updated in the same PR as the change it describes.
- **Screenshots:** any PR that changes the UI refreshes `img/screenshots/` with `scripts/screenshots.sh <image>`.
- **Decisions** live in `docs/decisions.md`. Change one only with the maintainer's agreement, and record the new decision and its reason there.
- **Gates before every push:** `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, and in `web/`: `npm run lint`, `npm run typecheck`, `npm test`. Run `gitleaks dir .` and confirm it is clean.
- **Upstream pins** are the git submodules under `upstream/`. Bump them in their own PR and summarise the upstream diff in it (config-key renames break the INI renderers). Regenerate the golden INI files with `UPDATE_GOLDEN=1 cargo test` and review the diff.
- **Security:** no secrets in git, rendered INI files, logs or exports. Every INI value goes through `ferrospot_config::ini`, which rejects control characters (prevents key injection). Keep the image non-root and free of `--privileged`; anything that needs more (stm32flash, RT scheduling) is an explicit opt-in mode.
- Pin every base image by tag and digest, and every GitHub Action by commit SHA with the version in a comment.
