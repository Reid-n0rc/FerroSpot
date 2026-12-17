//! Build a snapshot from raw `DVRef` responses, run the gates, write a report.

use std::fmt::Write as _;
use std::path::Path;

use crate::dvref::{self, ListKind, Parsed, ParsedList};
use crate::model::{FORMAT, Lists, Snapshot};

/// Gate settings.
#[derive(Debug, Clone)]
pub struct Gates {
    /// Override every list's entry floor (fixtures, tests). `None` = per-list floors.
    pub min_entries: Option<usize>,
    /// Largest allowed drop in a list's count versus the previous snapshot (0.25 = 25 %).
    pub max_drop: f64,
    /// Largest allowed share of rejected records in a list.
    pub max_rejected: f64,
}

impl Default for Gates {
    fn default() -> Self {
        Self {
            min_entries: None,
            max_drop: 0.25,
            max_rejected: 0.05,
        }
    }
}

/// What a build produced, with the gate verdict.
#[derive(Debug)]
pub struct Outcome {
    pub snapshot: Option<Snapshot>,
    pub report: String,
    pub failures: Vec<String>,
}

/// Build from `<raw>/<list>.json` files (every [`ListKind`] is required).
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn build(raw: &Path, previous: Option<&Snapshot>, gates: &Gates, now: &str) -> Outcome {
    let mut failures = Vec::new();
    let mut parsed: Vec<Parsed> = Vec::new();
    for kind in ListKind::ALL {
        let path = raw.join(format!("{}.json", kind.name()));
        match std::fs::read(&path) {
            Ok(body) => match dvref::parse(kind, &body) {
                Ok(p) => parsed.push(p),
                Err(e) => failures.push(format!("{}: {e}", kind.name())),
            },
            Err(e) => failures.push(format!("{}: reading {}: {e}", kind.name(), path.display())),
        }
    }

    let mut report = String::from("## DVRef host-file snapshot\n\n");
    let _ = writeln!(
        report,
        "| List | Entries | Rejected | Previous | Change |\n|---|---:|---:|---:|---:|"
    );
    let prev_counts = previous.map_or_else(Vec::new, |p| p.lists.counts());
    let mut lists = Lists::default();
    let mut source = None;
    for p in &parsed {
        let name = p.kind.name();
        let n = p.list.count();
        let rej = p.rejected.len();
        let prev = prev_counts
            .iter()
            .find(|(k, _)| *k == name)
            .map(|(_, c)| *c);
        #[allow(clippy::cast_precision_loss)]
        let change = prev
            .filter(|&c| c > 0)
            .map(|c| (n as f64 - c as f64) / c as f64);
        let _ = writeln!(
            report,
            "| {name} | {n} | {rej} | {} | {} |",
            prev.map_or_else(|| "—".into(), |c| c.to_string()),
            change.map_or_else(|| "—".into(), |c| format!("{:+.1} %", c * 100.0))
        );
        let floor = gates.min_entries.unwrap_or_else(|| p.kind.floor());
        if n < floor {
            failures.push(format!("{name}: {n} entries, below the floor of {floor}"));
        }
        if let Some(c) = change
            && c < -gates.max_drop
        {
            failures.push(format!(
                "{name}: dropped {:.1} % since the previous snapshot (limit {:.0} %)",
                -c * 100.0,
                gates.max_drop * 100.0
            ));
        }
        #[allow(clippy::cast_precision_loss)]
        let share = if n + rej == 0 {
            0.0
        } else {
            rej as f64 / (n + rej) as f64
        };
        if share > gates.max_rejected {
            failures.push(format!(
                "{name}: {rej} of {} records rejected (limit {:.0} %)",
                n + rej,
                gates.max_rejected * 100.0
            ));
        }
        source.get_or_insert_with(|| p.source.clone());
        match (&p.list, p.kind) {
            (ParsedList::Reflectors(l), ListKind::Ysf) => lists.ysf = Some(l.clone()),
            (ParsedList::Reflectors(l), ListKind::P25) => lists.p25 = Some(l.clone()),
            (ParsedList::Reflectors(l), ListKind::Nxdn) => lists.nxdn = Some(l.clone()),
            (ParsedList::Reflectors(l), ListKind::M17) => lists.m17 = Some(l.clone()),
            (ParsedList::Reflectors(l), ListKind::Urf) => lists.urf = Some(l.clone()),
            (ParsedList::Networks(l), ListKind::DmrNetworks) => {
                lists.dmr_networks = Some(l.clone());
            }
            _ => failures.push(format!("{name}: internal list/kind mismatch")),
        }
    }

    for p in parsed.iter().filter(|p| !p.rejected.is_empty()) {
        let _ = writeln!(
            report,
            "\n**Rejected in {}** (first 10 of {}):",
            p.kind.name(),
            p.rejected.len()
        );
        for r in p.rejected.iter().take(10) {
            let _ = writeln!(report, "- `{}`: {}", r.id, r.reason);
        }
    }
    let drift: Vec<String> = parsed
        .iter()
        .filter(|p| !p.unknown_fields.is_empty())
        .map(|p| {
            format!(
                "{}: {}",
                p.kind.name(),
                p.unknown_fields
                    .iter()
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        })
        .collect();
    if !drift.is_empty() {
        let _ = writeln!(
            report,
            "\n**New upstream fields** (not carried yet; update `dvref.rs` if useful):"
        );
        for d in &drift {
            let _ = writeln!(report, "- {d}");
        }
    }

    let snapshot = source
        .filter(|_| failures.is_empty())
        .map(|source| Snapshot {
            format: FORMAT,
            generated_at: now.to_owned(),
            content_hash: lists.content_hash(),
            source,
            lists,
        });
    if let Some(s) = &snapshot {
        let unchanged = previous.is_some_and(|p| p.content_hash == s.content_hash);
        let _ = writeln!(
            report,
            "\nContent hash `{}`{}.",
            &s.content_hash[..16],
            if unchanged {
                " (unchanged since the previous snapshot)"
            } else {
                ""
            }
        );
    }
    if failures.is_empty() {
        report.push_str("\n**Gates: passed.**\n");
    } else {
        report.push_str("\n**Gates: FAILED**\n");
        for f in &failures {
            let _ = writeln!(report, "- {f}");
        }
    }
    Outcome {
        snapshot,
        report,
        failures,
    }
}
