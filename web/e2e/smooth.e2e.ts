// Smooth live updates and flat page memory, with the simulator at a busy rate
// (FSP_SIM_SPEED in scripts/ux-test.sh). The soak runs BUDGETS.soak.prSeconds
// on pull requests and UX_SOAK_SECONDS (10 minutes) in the scheduled run.
import { expect, test } from '@playwright/test'
import { BUDGETS } from './budgets.ts'
import { emulatePhone, report, waitForActivity, waitForCalls } from './lib/browser.ts'
import { formatBytes, heapGrowth, maxFrameGap, type HeapSample } from './lib/metrics.ts'
import { TARGETS } from './targets.ts'

// The dashboard's Activity card and the Activity page's windowed list.
const LISTS = [
  { name: 'the activity list', path: '/', testId: 'last-heard', wait: waitForCalls },
  { name: 'the Activity page list', path: '/activity', testId: 'activity-list', wait: waitForActivity },
] as const

for (const list of LISTS) {
  test(`${list.name} updates without dropped frames on a low-end phone`, async ({ page }) => {
    await emulatePhone(page, { network: false })
    await page.goto(TARGETS.sim + list.path)
    await list.wait(page, 3)
    const seconds = 20
    const { frames, updates } = await page.evaluate(
      async ({ ms, testId }) => {
        const frames: number[] = []
        let updates = 0
        const body = document.querySelector(`[data-testid="${testId}"]`)
        const mo = new MutationObserver(() => updates++)
        if (body) mo.observe(body, { childList: true, subtree: true, characterData: true })
        await new Promise<void>((resolve) => {
          const end = performance.now() + ms
          const tick = (t: number) => {
            frames.push(t)
            if (t < end) requestAnimationFrame(tick)
            else resolve()
          }
          requestAnimationFrame(tick)
        })
        mo.disconnect()
        return { frames, updates }
      },
      { ms: seconds * 1000, testId: list.testId },
    )
    const gap = maxFrameGap(frames)
    report('longest frame gap', gap, ' ms')
    report('list updates', updates)
    expect(updates, 'the list changed while measuring').toBeGreaterThan(0)
    expect(gap, 'longest gap between frames (ms)').toBeLessThanOrEqual(BUDGETS.live.frameGapMs)
  })
}

test('page memory stays flat with the live feed running', async ({ page }) => {
  const seconds = Number(process.env.UX_SOAK_SECONDS) || BUDGETS.soak.prSeconds
  test.setTimeout((seconds + 120) * 1000)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('HeapProfiler.enable')
  await page.goto(TARGETS.sim)
  await waitForCalls(page, 5)
  // Let the page warm up (first renders, caches) before the baseline.
  await page.waitForTimeout(5000)

  const samples: HeapSample[] = []
  const start = Date.now()
  const step = Math.max(5, Math.round(seconds / 20))
  for (let t = 0; t <= seconds; t += step) {
    await cdp.send('HeapProfiler.collectGarbage')
    const { usedSize } = await cdp.send('Runtime.getHeapUsage')
    samples.push({ t: (Date.now() - start) / 1000, bytes: usedSize })
    if (t < seconds) await page.waitForTimeout(step * 1000)
  }
  const growth = heapGrowth(samples)
  report('soak length', seconds, ' s')
  report('heap at start', formatBytes(samples[0].bytes))
  report('heap at end', formatBytes(samples[samples.length - 1].bytes))
  report('heap trend growth', formatBytes(Math.max(0, growth)))
  expect(growth, 'heap growth over the run (bytes)').toBeLessThanOrEqual(
    BUDGETS.soak.maxHeapGrowthBytes,
  )
})
