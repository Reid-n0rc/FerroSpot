# Public host-file site (decision 13)

`.github/workflows/hostfiles.yml` builds the DVRef host-file set every two
hours and publishes it to Cloudflare Pages, by default at
`https://hostfiles.nzop.com`. This page covers setup, operation and the rules
the site follows.

## What is published

| File | For | Notes |
|---|---|---|
| `YSFHosts.json` | YSFGateway, DGIdGateway | |
| `P25Hosts.json` | P25Gateway | Extra keys `name`, `country`, `description` (ignored by the gateway) |
| `NXDNHosts.json` | NXDNGateway | As P25 |
| `M17Hosts.txt` | M17Gateway | `M17-<designator> <host> <port>`, `#` header with credit |
| `reflectors.json` | Dashboards, tools | Canonical snapshot; schema in `reflectors.schema.json` |
| `manifest.json` | Automated clients | File list with sizes and SHA-256, `site_hash`, fetch policy |
| `ATTRIBUTION.txt` | | Credit, licence, AUP link |
| `index.html`, `_headers`, `robots.txt` | Site plumbing | |

Each gateway file holds only records that pass every read in that gateway's
parser, because one bad record makes the G4KLX JSON parsers drop the whole
file. Verified 2026-12-17 against the real gateways: YSFGateway loaded 1772,
P25Gateway 528, NXDNGateway 479 and M17Gateway 179 reflectors. P25Gateway
and NXDNGateway open the file read-write, so it must not be read-only on the
hotspot.

There is no D-Star file: DVRef has paused its REF/DCS/XRF listings, and
DStarGateway ships its own `DStar_Hosts.json`.

## Setup (one time, maintainer)

1. **Cloudflare API token.** In the Cloudflare dashboard, *My Profile → API
   Tokens → Create Token → Custom token*, with permission **Account →
   Cloudflare Pages → Edit** for the account that holds `nzop.com`. Nothing
   else.
2. **GitHub settings** (*Settings → Secrets and variables → Actions*):
   secret `CLOUDFLARE_API_TOKEN` (the token) and `CLOUDFLARE_ACCOUNT_ID`
   (from the dashboard URL or a domain's overview page) as a **variable**
   (it isn't sensitive; a secret of that name works too). The token has no
   *Memberships: Read*, so wrangler needs the account ID. `DVREF_API_TOKEN`
   is already set.
3. **Optional repository variables:** `HOSTFILES_SITE_URL` (default
   `https://hostfiles.nzop.com`) and `HOSTFILES_PAGES_PROJECT` (default
   `ferrospot-hostfiles`).
4. **First deploy:** *Actions → Host files → Run workflow* on `main` with
   *force_deploy*. The workflow creates the Pages project if it doesn't
   exist.
5. **Custom domain:** Pages project → *Custom domains* → add
   `hostfiles.nzop.com`. With `nzop.com` on the same account, Cloudflare
   creates the DNS record.
6. **Rate limiting** (zone `nzop.com`, *Security → WAF*), see below.

Until the Cloudflare secrets exist the workflow still builds and updates the
`hostfiles-data` branch; it only skips the deploy.

## How a run decides what to publish

- The **site hash** covers every published file with timestamps and
  volatile fields (`last_verified_at`) cleared, so it changes only when a
  published byte would change for a reason other than the clock.
- `hostfiles-data` is updated when the hash differs from the branch's
  manifest. The site is deployed when the hash differs from what
  `${HOSTFILES_SITE_URL}/manifest.json` serves now, or with *force_deploy*.
  A failed deploy is therefore retried by the next run.
- A failed gate (short or shrinking list, too many rejected records, licence
  change) fails the run and publishes nothing; the site keeps serving the
  last good set. GitHub e-mails the failure.

## Rules the site follows

**Toward DVRef** (AUP <https://dvref.com/aup/>, API guide
<https://dvref.com/docs/api-guide/>):

- Retrieval through the documented API only, with the project token and an
  identifying User-Agent (`FerroSpot-hostfiles/<commit> (+repo URL)`).
- 6 requests per run, 30 s apart, every 2 hours: about 3 per hour against
  the token's 60. `Retry-After` is honoured; a failed fetch fails the run
  and nothing is republished.
- Credit on every file and page ("Reflector data provided by DVRef —
  https://dvref.com/"), the licence, a note that the data was modified, and
  "Not affiliated with or endorsed by DVRef". No DVRef name or logo as
  branding.
- A licence other than CC BY 4.0 in a response stops the build.

**Toward clients** (stated on the index page and in `manifest.json`):

- No account or token.
- Fetch each file at most once per hour; every 6 hours or daily, at a random
  minute, is suggested.
- Conditional requests (`If-None-Match` / `If-Modified-Since`) and an
  identifying User-Agent.
- No uptime guarantee; keep the last good copy.

`_headers` sets `Cache-Control: public, max-age=3600` on the files (300 s on
`manifest.json` and the index), CORS `*`, `nosniff` and a strict CSP on the
index page.

## Rate limiting

Static files from the Cloudflare edge cost nothing per request, so limits
exist to stop abuse, not to protect an origin. Suggested rules on the
`nzop.com` zone (check the periods your plan offers; the free plan has one
rate-limiting rule with short counting periods):

- **Rate limiting rule:** hostname `hostfiles.nzop.com`, same IP, more than
  30 requests in 10 seconds → block for the longest period offered. A client
  that downloads all files at once makes about 10 requests.
- **Custom rule (optional):** block requests to `hostfiles.nzop.com` with an
  empty User-Agent.

## Monitoring

- Failed runs: GitHub workflow notifications.
- Availability: an HTTP check on `https://hostfiles.nzop.com/manifest.json`
  (status 200, body contains `site_hash`), e.g. in the homelab Gatus.
