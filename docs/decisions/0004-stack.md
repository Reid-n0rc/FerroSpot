# 0004 · Stack

**Decision:** Rust backend (axum + tokio + serde/schemars); React + Vite + TypeScript frontend, built to static files and embedded in the Rust binary

**Why:** Low, predictable memory on SBCs; no Node at runtime; API-first. npm Dependabot updates grouped, plus npm audit in CI.
