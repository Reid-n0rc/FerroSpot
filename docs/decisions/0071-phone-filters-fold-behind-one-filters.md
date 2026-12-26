# 0071 · Phone filters fold behind one *Filters* button (2026-12-19, Hermes as delegated design owner)

**Decision:** Below 600 px a page's filter bar shows only its main search; the other filters (on Activity: mode, target, time, source and the view options) sit behind a *Filters* button under it, with the number that are on (*Filters (2)*) and `aria-expanded`, and open in place, not in a sheet. A link that brings any of those filters opens them. From 600 px every filter stays in the row.

**Why:** On a 360–390 px phone the full Activity filter bar was about 580 px tall, so the first call started below the fold and the page looked empty (UI polish pass). The search is what phone users do most; the rest is one tap away, and the count says when something hidden narrows the list. Opening in place (no sheet) keeps the one-sheet rule and the URL-backed filters as they are.
