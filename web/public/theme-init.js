// Applies the saved colour theme before the first paint, so a page in dark
// mode never flashes light (or the reverse). It is a classic script loaded
// from <head>, which blocks rendering, rather than inline code, which the
// Content-Security-Policy (`script-src 'self'`) forbids. Keep the key and
// values in step with `src/theme.ts`.
;(function () {
  try {
    var pref = window.localStorage.getItem('ferrospot.theme')
    if (pref === 'light' || pref === 'dark') {
      document.documentElement.setAttribute('data-theme', pref)
    }
  } catch {
    // Storage unavailable: follow the system theme.
  }
})()
