# 0054 · Accessibility is release-blocking for UI changes

**Decision:** Any PR that adds or changes UI meets WCAG 2.2 AA in both themes before it merges: accessible names (containing the visible text), alt text or decorative marking, contrast (4.5:1 text, 3:1 large text and non-text UI), no colour-only meaning, keyboard and focus, target size, reduced motion, announced live updates. Reviewers (human or agent) treat a failure like a failing test; known gaps stay in `web/e2e/gaps.ts` only with an issue and the maintainer's agreement. Checklist in the PR template; standard in `docs/ux.md` → Accessibility standard.

**Why:** The maintainer, 2026-12-19: "Accessibility features like alt text and element names should be considered a critical review item for new UI features." Hotspot dashboards are used on phones, in cars and by operators with low vision; axe in CI catches only part of this. Recorded by Hermes, delegated by Derek.
