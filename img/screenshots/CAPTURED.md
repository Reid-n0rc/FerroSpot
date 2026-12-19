Captured 2026-12-19T12:58Z from image `localhost/ferrospot:login` at commit `1826697`.

Refreshed for #178 (Activity noise filters, display settings) on 2026-12-19T12:27Z
from `npm run build:demo` (simulated data), with Playwright 1.66 (Chromium, the
pinned `mcr.microsoft.com/playwright` image), dark scheme, 2× pixels:
`dashboard-desktop`, `dashboard-mobile-page2`, `activity-desktop`,
`activity-mobile`, `activity-filtered-desktop`, `activity-sheet-mobile`, and the
new `activity-stations-desktop`, `display-settings-desktop` and
`display-settings-mobile`. The others are unchanged.

Refreshed for #38 at 2026-12-19T12:44Z: the dashboard images (`dashboard-*.png` except `dashboard-edit-desktop.png`) from the demo build (`npm run build:demo`, clock pinned to a loop's 8th second, an RF call on air) with Playwright 1.66, for #38; the rest from image `localhost/ferrospot:live` at commit `2ff0b2f`. `scripts/screenshots.sh` fails under this toolbox's Podman (`cannot set shmsize when running in the host IPC namespace`).

Refreshed for #184 (caller names from the DMR ID database) on 2026-12-19 from
`npm run build:demo` (simulated data, made-up names), with Playwright 1.66
(Chromium, the pinned `mcr.microsoft.com/playwright` image), dark scheme, 2×
pixels, clock fixed at 2026-12-19 ~12:00Z: `dashboard-desktop`,
`dashboard-mobile`, `activity-desktop`, `activity-mobile`,
`activity-filtered-desktop`, `activity-sheet-mobile`, and the new
`activity-sheet-unknown-desktop`. The others are unchanged.
