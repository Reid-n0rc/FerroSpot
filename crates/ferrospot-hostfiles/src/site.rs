//! The published file set: gateway files, canonical snapshot, manifest,
//! an index page and Cloudflare Pages `_headers`.
//!
//! The same set goes to the `hostfiles-data` branch (bundled in images) and
//! to the public site. [`Site::site_hash`] is computed with every timestamp
//! and volatile field cleared, so it changes only when a published byte
//! would change for a reason other than the clock; CI deploys only then.

use std::fmt::Write as _;

use serde_json::json;
use sha2::{Digest, Sha256};

use crate::model::Snapshot;
use crate::render::{self, Rendered};

/// How clients should use the site; shown on the index page and in the manifest.
pub const REBUILD_HOURS: u32 = 2;
/// Fastest a client should re-fetch one file.
pub const MIN_FETCH_HOURS: u32 = 1;
/// Suggested client refresh interval.
pub const SUGGESTED_FETCH_HOURS: u32 = 6;

/// Settings for the published pages.
#[derive(Debug, Clone)]
pub struct Options {
    /// Public base URL (`https://hostfiles.example.org`), for examples.
    pub site_url: Option<String>,
    /// Source repository URL (code and issue tracker).
    pub source_url: String,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            site_url: None,
            source_url: "https://github.com/gx1400/FerroSpot".into(),
        }
    }
}

/// The rendered site.
#[derive(Debug, Clone)]
pub struct Site {
    /// `(path, contents)`, sorted by path.
    pub files: Vec<(String, String)>,
    pub site_hash: String,
    /// Gateway files with their skipped records.
    pub rendered: Vec<Rendered>,
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .fold(String::with_capacity(64), |mut s, b| {
            let _ = write!(s, "{b:02x}");
            s
        })
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Build the full file set.
///
/// # Panics
/// Never: only plain data is serialised.
#[must_use]
pub fn build(snapshot: &Snapshot, opts: &Options) -> Site {
    let (files, rendered) = content_files(snapshot, opts);
    let (stable_files, _) = content_files(&snapshot.stable(), opts);
    let mut stable_bytes = Vec::new();
    for (path, body) in &stable_files {
        stable_bytes.extend_from_slice(path.as_bytes());
        stable_bytes.push(0);
        stable_bytes.extend_from_slice(body.as_bytes());
        stable_bytes.push(0);
    }
    let site_hash = sha256_hex(&stable_bytes);

    let mut all = files;
    let manifest = manifest(snapshot, &all, &rendered, &site_hash);
    all.push(("manifest.json".into(), manifest));
    all.sort_by(|a, b| a.0.cmp(&b.0));
    Site {
        files: all,
        site_hash,
        rendered,
    }
}

fn content_files(snapshot: &Snapshot, opts: &Options) -> (Vec<(String, String)>, Vec<Rendered>) {
    let rendered = render::all(snapshot);
    let mut files: Vec<(String, String)> = rendered
        .iter()
        .map(|r| (r.name.to_owned(), r.text.clone()))
        .collect();
    let mut canonical = serde_json::to_string_pretty(snapshot).expect("plain data serialises");
    canonical.push('\n');
    files.push(("reflectors.json".into(), canonical));
    files.push(("reflectors.schema.json".into(), crate::model::schema_json()));
    files.push(("ATTRIBUTION.txt".into(), render::attribution(snapshot)));
    files.push((
        "GENERATED_AT".into(),
        format!("{}\n", snapshot.generated_at),
    ));
    files.push(("_headers".into(), headers()));
    files.push(("robots.txt".into(), "User-agent: *\nAllow: /\n".into()));
    let listed: Vec<(String, String)> = files.clone();
    files.push((
        "index.html".into(),
        index(snapshot, &listed, &rendered, opts),
    ));
    (files, rendered)
}

/// Cloudflare Pages response headers.
fn headers() -> String {
    format!(
        "/*\n  Cache-Control: public, max-age={max_age}\n  Access-Control-Allow-Origin: *\n  \
         X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n\
         /*.txt\n  Content-Type: text/plain; charset=utf-8\n\
         /GENERATED_AT\n  Content-Type: text/plain; charset=utf-8\n\
         /manifest.json\n  Cache-Control: public, max-age=300\n\
         /\n  Cache-Control: public, max-age=300\n  \
         Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\n",
        max_age = MIN_FETCH_HOURS * 3600
    )
}

fn manifest(
    snapshot: &Snapshot,
    files: &[(String, String)],
    rendered: &[Rendered],
    site_hash: &str,
) -> String {
    let entries: Vec<_> = files
        .iter()
        .filter(|(p, _)| !p.starts_with('_') && p != "index.html" && p != "robots.txt")
        .map(|(path, body)| {
            let r = rendered.iter().find(|r| r.name == path);
            json!({
                "name": path,
                "bytes": body.len(),
                "sha256": sha256_hex(body.as_bytes()),
                "gateways": r.map(|r| r.gateways),
                "entries": r.map(|r| r.kept),
            })
        })
        .collect();
    let doc = json!({
        "format": crate::model::FORMAT,
        "generated_at": snapshot.generated_at,
        "content_hash": snapshot.content_hash,
        "site_hash": site_hash,
        "source": snapshot.source,
        "policy": {
            "rebuilt_every_hours": REBUILD_HOURS,
            "min_fetch_interval_hours": MIN_FETCH_HOURS,
            "suggested_fetch_interval_hours": SUGGESTED_FETCH_HOURS,
        },
        "files": entries,
    });
    let mut text = serde_json::to_string_pretty(&doc).expect("plain data serialises");
    text.push('\n');
    text
}

fn human(bytes: usize) -> String {
    #[allow(clippy::cast_precision_loss)]
    let kb = bytes as f64 / 1024.0;
    if kb < 1024.0 {
        format!("{kb:.0} KB")
    } else {
        format!("{:.1} MB", kb / 1024.0)
    }
}

#[allow(clippy::too_many_lines)]
fn index(
    snapshot: &Snapshot,
    files: &[(String, String)],
    rendered: &[Rendered],
    opts: &Options,
) -> String {
    let s = &snapshot.source;
    let base = opts.site_url.as_deref().unwrap_or("").trim_end_matches('/');
    let src = esc(&opts.source_url);
    let mut rows = String::new();
    for r in rendered {
        let size = files
            .iter()
            .find(|(p, _)| p == r.name)
            .map_or(0, |(_, b)| b.len());
        let _ = writeln!(
            rows,
            "<tr><td><a href=\"{n}\">{n}</a></td><td>{g}</td><td class=\"n\">{k}</td><td class=\"n\">{sz}</td></tr>",
            n = esc(r.name),
            g = esc(r.gateways),
            k = r.kept,
            sz = human(size)
        );
    }
    for (name, what) in [
        (
            "reflectors.json",
            "Canonical snapshot (all lists, enriched; <a href=\"reflectors.schema.json\">schema</a>)",
        ),
        (
            "manifest.json",
            "File list with SHA-256 hashes, for automated clients",
        ),
        ("ATTRIBUTION.txt", "Credit and licence"),
    ] {
        let size = files
            .iter()
            .find(|(p, _)| p == name)
            .map_or_else(|| "—".into(), |(_, b)| human(b.len()));
        let _ = writeln!(
            rows,
            "<tr><td><a href=\"{name}\">{name}</a></td><td>{what}</td><td class=\"n\"></td><td class=\"n\">{size}</td></tr>"
        );
    }
    let counts: Vec<String> = snapshot
        .lists
        .counts()
        .iter()
        .map(|(k, n)| format!("{k} {n}"))
        .collect();
    let example = if base.is_empty() {
        "https://&lt;this site&gt;/YSFHosts.json".to_owned()
    } else {
        format!("{}/YSFHosts.json", esc(base))
    };
    format!(
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Host files for MMDVM gateways</title>
<style>
body{{font:16px/1.5 system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem;color:#1d232a;background:#fff}}
@media (prefers-color-scheme:dark){{body{{color:#e3e7ec;background:#14181d}}a{{color:#8ab4ff}}th,td{{border-color:#333b44!important}}code,pre{{background:#1f252c!important}}}}
table{{border-collapse:collapse;width:100%;margin:1rem 0}}th,td{{text-align:left;padding:.35rem .5rem;border-bottom:1px solid #d5dbe1;vertical-align:top}}
td.n,th.n{{text-align:right;white-space:nowrap}}code,pre{{background:#f1f4f7;border-radius:4px;padding:.1rem .3rem}}pre{{padding:.6rem;overflow-x:auto}}
small{{color:#6b7682}}h1{{font-size:1.6rem}}h2{{font-size:1.2rem;margin-top:2rem}}
</style>
</head>
<body>
<h1>Host files for MMDVM gateways</h1>
<p>Reflector host files for G4KLX's YSFGateway, DGIdGateway, P25Gateway, NXDNGateway and M17Gateway, built from the <a href="https://dvref.com/">DVRef</a> reflector registry. Free to use, no account or token needed.</p>
<p><small>Built {generated} UTC from DVRef data ({counts}). Rebuilt every {rebuild} hours; files change only when the data does.</small></p>

<h2>Files</h2>
<table>
<thead><tr><th>File</th><th>For</th><th class="n">Entries</th><th class="n">Size</th></tr></thead>
<tbody>
{rows}</tbody>
</table>
<p>D-Star: DVRef has paused its REF/DCS/XRF listings, so there is no D-Star file here. DStarGateway ships its own <code>DStar_Hosts.json</code>.</p>

<h2>Fair use</h2>
<ul>
<li>Fetch each file <strong>at most once per hour</strong>; every {suggested} hours or daily, at a random minute, is plenty.</li>
<li>Send conditional requests (<code>If-None-Match</code> / <code>If-Modified-Since</code>): an unchanged file costs a tiny 304 reply.</li>
<li>Send a <code>User-Agent</code> naming your software and version, ideally with your callsign or a contact URL.</li>
<li>Keep your last good copy and carry on with it if a download fails. There is no uptime guarantee.</li>
<li>Clients that ignore these rules may be rate-limited or blocked.</li>
</ul>
<pre>curl -fsSL -A "MyHotspot/1.0 (N0CALL)" -z YSFHosts.json -o YSFHosts.json \
  {example}</pre>

<h2>Credit and licence</h2>
<p>{attribution}. Licensed under <a href="{license_url}">{license}</a>. Modified: {modified}</p>
<p>Not affiliated with or endorsed by DVRef. Reflector listings are managed by their operators at <a href="https://dvref.com/">dvref.com</a>; send corrections there. Problems with these files: <a href="{src}/issues">{src}/issues</a>.</p>
<p><small>Generated by <a href="{src}">FerroSpot</a>'s <code>ferrospot-hostfiles</code> (GPL-3.0-or-later). Use of DVRef's API follows its <a href="{aup}">acceptable use policy</a>.</small></p>
</body>
</html>
"#,
        generated = esc(&snapshot.generated_at),
        counts = esc(&counts.join(", ")),
        rebuild = REBUILD_HOURS,
        suggested = SUGGESTED_FETCH_HOURS,
        attribution = esc(&s.attribution),
        license_url = esc(&s.license_url),
        license = esc(&s.license),
        modified = esc(&s.modified),
        aup = esc(&s.aup_url),
    )
}

#[cfg(test)]
mod tests {
    use super::esc;

    #[test]
    fn escapes_html() {
        assert_eq!(
            esc("<a href=\"x\">&</a>"),
            "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;"
        );
    }
}
