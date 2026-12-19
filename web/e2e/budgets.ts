// UX budgets checked by the Playwright suite (issue #95, NFR-1, NFR-11).
// The one place to change a number (decision 23). A change needs the
// maintainer's or delegate's agreement, recorded in docs/decisions.md.
//
// The Pi runs headless: nobody browses on it. People open the dashboard from
// another device on the network, often an old or cheap phone over home Wi-Fi.
// The CPU throttle and the network profile below stand in for that phone, not
// for the Pi. The Pi's own budgets (server memory, CPU, image size, SD-card
// writes) are #93's and are checked elsewhere.

const MiB = 1024 * 1024

export const BUDGETS = {
  /** The viewing device: a low-end phone on weak home Wi-Fi. */
  device: {
    /** Chromium CPU slow-down (CDP Emulation.setCPUThrottlingRate). */
    cpuThrottle: 6,
    /** Weak 2.4 GHz Wi-Fi at the edge of range, on the same LAN as the Pi. */
    network: {
      latencyMs: 100,
      downloadBytesPerSecond: (2_000_000 / 8) | 0,
      uploadBytesPerSecond: (1_000_000 / 8) | 0,
    },
    /** A small phone screen, for layout checks. */
    narrowWidthPx: 360,
  },

  /** Per route, on first load with the device above. */
  load: {
    /** Largest contentful paint: the page looks ready. */
    lcpMs: 2500,
    /** Time to interactive: the page answers input without delay. */
    interactiveMs: 3500,
    /** No single main-thread task longer than this, during or after load. */
    longTaskMs: 200,
    /** Everything transferred on a first, uncached load. */
    firstLoadBytes: 1 * MiB,
  },

  /** Live feed, with the simulator running. */
  live: {
    /** A new simulated call is on screen within this time of the simulator starting it. */
    newCallMs: 1000,
    /** Longest gap between two painted frames while the activity list updates. */
    frameGapMs: 100,
  },

  /** Page memory over a long run (a kiosk left open for days). */
  soak: {
    /** Run length on pull requests. */
    prSeconds: 60,
    /** Run length in the scheduled run (UX_SOAK_SECONDS=600). */
    scheduledSeconds: 600,
    /** Allowed growth of the JS heap trend line over the run, after garbage collection. */
    maxHeapGrowthBytes: 2 * MiB,
  },

  /** axe-core impacts that fail the build: all of them, since an
   * accessibility finding blocks a UI change like a failing test (decision
   * 54). axe's impact is how much one element hurts, not whether the WCAG
   * criterion fails, so a "minor" finding is still a failure. */
  a11yFailImpacts: ['minor', 'moderate', 'serious', 'critical'],
} as const
