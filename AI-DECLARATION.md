---
version: "0.1.2"
level: auto
processes:
  design: auto
  implementation: auto
  testing: auto
  documentation: auto
  review: auto
  deployment: auto
---

This format is based on [AI-DECLARATION.md](https://ai-declaration.md/en/0.1.2).

## Notes

- FerroSpot is AI-agent generated. Its requirements, architecture, code, tests, documentation, CI and releases are
  written by AI agents: [Hermes Agent](https://hermes-agent.nousresearch.com) running [Claude](https://claude.ai)
  by Anthropic for the maintainer (@gx1400), plus the agents contributors bring (Claude Code, Antigravity and others).
- The maintainer delegated the project's design decisions, pull-request reviews and merges to his agent
  ("take the reins until I dial you back"). Most changes are reviewed and merged by an AI agent, not by a person.
- The human developers are hams playing with these tools. They are **not** competent in Rust or TypeScript and do
  not review the code line by line. Treat every part of the code base as unreviewed by a human expert.
- Guardrails are automated, not human: CI gates (fmt, clippy, tests, coverage, lint, gitleaks, cargo-deny, image
  scan), rules for agents in [`AGENTS.md`](AGENTS.md), and recorded decisions in
  [`docs/decisions.md`](docs/decisions.md).
- Third-party components it packages (the G4KLX MMDVM programs, Mosquitto, s6-overlay and others) are written by
  their own authors; this declaration covers FerroSpot's own code and docs.
