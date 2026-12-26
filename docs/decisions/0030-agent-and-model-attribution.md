# 0030 · Agent and model attribution

**Decision:** Commits an agent contributes to carry a `Co-authored-by:` trailer with the address the agent's vendor documents (none if the vendor documents none; never an invented address), with the human operator as author. Issues, PRs and `### Claim` comments written by an agent name the **Agent** and the **Model**; the claim template, PR template and issue forms gain a `Model` field. Amends decision 15. Hermes, delegated by Derek, 2026-12-18 (#166)

**Why:** Several harnesses and models work this repo; knowing which model wrote a change tells reviewers what to check, and vendor-documented addresses keep commits from being attributed to strangers' accounts.
