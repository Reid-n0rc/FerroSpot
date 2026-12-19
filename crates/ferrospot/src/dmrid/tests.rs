//! Tests of the DMR ID database: index and builder here, the download in
//! `fetch_tests.rs`, the updater in `updater_tests.rs`.

use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use super::index::{BuildError, Builder, Built, Index, MAX_LINE_BYTES, TempFile, callsign_key};
use super::{Caller, INDEX_FILE, lookup_cli};

#[path = "fetch_tests.rs"]
pub(crate) mod fetch_tests;
#[path = "updater_tests.rs"]
mod updater_tests;

/// A fresh directory, removed on drop.
pub(super) struct TempDir(pub PathBuf);

impl TempDir {
    pub(super) fn new(tag: &str) -> Self {
        static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("fsp-dmrid-{tag}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub(super) const HEADER: &str = "RADIO_ID,CALLSIGN,FIRST_NAME,LAST_NAME,CITY,STATE,COUNTRY\r\n";

/// `n` rows: IDs 1000000, 1000003, ..., callsigns K0AB, K1AB, ...
pub(super) fn csv_rows(n: usize) -> String {
    let mut s = String::from(HEADER);
    for i in 0..n {
        write!(
            s,
            "{},K{i}AB,Name{i},,City{},State{},Country\r\n",
            1_000_000 + 3 * i,
            i % 7,
            i % 3
        )
        .unwrap();
    }
    s
}

fn build_in(dir: &Path, csv: &[u8], chunk: usize) -> Result<Built, BuildError> {
    let mut b = Builder::new(dir, 0, "test banner")?;
    for part in csv.chunks(chunk.max(1)) {
        b.push(part)?;
    }
    b.finish()
}

/// Build and install into `dir`; returns the open index.
pub(super) fn install(dir: &Path, csv: &[u8]) -> (Index, Built) {
    let built = build_in(dir, csv, 7).unwrap();
    let index_path = dir.join(INDEX_FILE);
    std::fs::copy(temp_path(&built.index), &index_path).unwrap();
    (Index::open(&index_path).unwrap(), built)
}

fn temp_path(t: &TempFile) -> PathBuf {
    t.path().to_path_buf()
}

fn caller(id: u32, callsign: &str, name: &str, city: &str, state: &str, country: &str) -> Caller {
    Caller {
        id,
        callsign: callsign.into(),
        name: name.into(),
        city: city.into(),
        state: state.into(),
        country: country.into(),
    }
}

#[test]
fn builds_and_reads_the_radioid_format() {
    let d = TempDir::new("format");
    let csv = "\u{feff}radio_id,Callsign,FIRST_NAME,LAST_NAME,CITY,STATE,COUNTRY\r\n\
        1023007,va3boc,Hans,,Cornwall,Ontario,Canada\r\n\
        \r\n\
        1023008,VE3JMR,Mark,,\"Niagara, Falls\",Ontario,Canada\r\n\
        1023009,4X1BY/M,\"Al \"\"Big\"\" T\"x,,,,\r\n\
        1023010,N0CALL,Tab\tand\u{7},,,,United States\r\n\
        3212661,W1AW,,,,,\r\n\
        3212662,4X1BY,Second,,,,\r\n\
        7340054,YY4CGE,Eleazar,,\"La Victoria Aragua\",,Venezuela\n\
        7340055,ABCDEFGHIJ,Long,,,,\"Ends quoted\"";
    let (index, built) = install(&d.0, csv.as_bytes());
    assert_eq!((built.entries, built.skipped), (8, 0));
    assert_eq!(index.len(), 8);
    // A quoted last field; a callsign too long for a key is found by ID only.
    assert_eq!(
        index.by_id(7_340_055).unwrap().unwrap().country,
        "Ends quoted"
    );
    assert_eq!(index.by_callsign("ABCDEFGHIJ").unwrap(), None);
    let id = |n| index.by_id(n).unwrap();
    assert_eq!(
        id(1_023_007),
        Some(caller(
            1_023_007, "VA3BOC", "Hans", "Cornwall", "Ontario", "Canada"
        ))
    );
    assert_eq!(id(1_023_008).unwrap().city, "Niagara, Falls");
    // Quotes inside a quoted field; text after the closing quote is dropped.
    assert_eq!(id(1_023_009).unwrap().name, "Al \"Big\" T");
    let n0call = id(1_023_010).unwrap();
    assert_eq!(n0call.name, "Tab and");
    assert_eq!(n0call.location().as_deref(), Some("United States"));
    assert_eq!(id(3_212_661).unwrap().location(), None);
    assert_eq!(
        id(7_340_054).unwrap().location().as_deref(),
        Some("La Victoria Aragua, Venezuela")
    );
    for missing in [1, 1_023_006, 1_023_011, 9_999_999] {
        assert_eq!(id(missing), None, "{missing}");
    }
    // By base callsign, any case; the lowest ID of a callsign with several.
    let cs = |c: &str| index.by_callsign(c).unwrap().map(|c| c.id);
    assert_eq!(cs("va3boc"), Some(1_023_007));
    assert_eq!(cs("4X1BY"), Some(1_023_009));
    assert_eq!(cs("4x1by/p"), Some(1_023_009));
    assert_eq!(cs("NZ0P"), None);
    assert_eq!(cs("ZZZZZZZ"), None, "after the last key");
    assert_eq!(cs("TOOLONGCALL"), None);
    assert_eq!(cs(""), None);
    // The trait answers the same.
    assert_eq!(
        super::Lookup::by_id(&index, 3_212_661)
            .unwrap()
            .unwrap()
            .callsign,
        "W1AW"
    );
    assert_eq!(
        super::Lookup::by_callsign(&index, "w1aw")
            .unwrap()
            .unwrap()
            .id,
        3_212_661
    );
    let dat = std::fs::read_to_string(temp_path(&built.dat)).unwrap();
    assert!(
        dat.starts_with("# test banner\n1023007\tVA3BOC\tHans\n"),
        "{dat}"
    );
    assert!(dat.contains("1023010\tN0CALL\tTab and\n"), "{dat}");
    assert!(dat.contains("3212661\tW1AW\t\n"), "{dat}");
    // Re-rendering from the index gives the same file.
    let mut again = Vec::new();
    index.write_dat(&mut again, "test banner").unwrap();
    assert_eq!(String::from_utf8(again).unwrap(), dat);
}

#[test]
fn many_rows_any_chunking() {
    let csv = csv_rows(300);
    for chunk in [1, 13, 4096] {
        let d = TempDir::new("many");
        let (index, built) = install(&d.0, csv.as_bytes());
        let _ = chunk;
        let again = build_in(&d.0, csv.as_bytes(), chunk).unwrap();
        assert_eq!(again.entries, 300);
        assert_eq!(built.entries, 300);
        for i in 0..300u32 {
            let id = 1_000_000 + 3 * i;
            let c = index.by_id(id).unwrap().unwrap();
            assert_eq!(c.callsign, format!("K{i}AB"));
            assert_eq!(c.city, format!("City{}", i % 7));
            assert_eq!(c.state, format!("State{}", i % 3));
            assert_eq!(index.by_id(id + 1).unwrap(), None);
            assert_eq!(index.by_callsign(&c.callsign).unwrap().unwrap().id, id);
            assert_eq!(index.id_at(i as usize).unwrap(), id);
        }
        assert!(index.id_at(300).is_err());
    }
}

#[test]
fn unsorted_input_is_sorted_and_repeats_dropped() {
    let d = TempDir::new("unsorted");
    let mut csv = format!(
        "{HEADER}300,K3AA,C,,,,\n100,K1AA,A,,,,\n200,K2AA,B,,,,\n100,K1BB,Again,,,,\n300,K3AA,Again,,,,\n300,K3AA,Twice,,,,\n400,K1AA,D,,,,\n"
    );
    for i in 0..10 {
        writeln!(csv, "{},P{i}AD,,,,,", 1000 + i).unwrap();
    }
    let (index, built) = install(&d.0, csv.as_bytes());
    // 300 right after 300 is caught while reading; the rest when sorting.
    assert_eq!((built.entries, built.skipped), (14, 3));
    assert_eq!(index.by_id(100).unwrap().unwrap().name, "A");
    assert_eq!(index.by_id(300).unwrap().unwrap().name, "C");
    assert_eq!(index.by_callsign("K1AA").unwrap().unwrap().id, 100);
    assert_eq!(
        index.by_callsign("K1BB").unwrap(),
        None,
        "dropped with its ID"
    );
    assert_eq!(index.by_callsign("K3AA").unwrap().unwrap().id, 300);
}

#[test]
fn invalid_rows_are_skipped_up_to_a_tenth() {
    let d = TempDir::new("invalid");
    let mut csv = csv_rows(45);
    for bad in [
        "0,K0ZZ,,,,,",
        "16777216,K0ZZ,,,,,",
        "x,K0ZZ,,,,,",
        "5,,,,,,",
        "6,BAD CALL,,,,,",
    ] {
        csv.push_str(bad);
        csv.push('\n');
    }
    let (_, built) = install(&d.0, csv.as_bytes());
    assert_eq!((built.entries, built.skipped), (45, 5));
    csv.push_str("7,/K0ZZ,,,,,\n");
    match build_in(&d.0, csv.as_bytes(), 64) {
        Err(BuildError::TooManyInvalid { bad: 6, rows: 51 }) => {}
        other => panic!("{other:?}"),
    }
}

#[test]
fn refuses_what_is_not_a_user_list() {
    let d = TempDir::new("refuse");
    let err = |csv: &[u8]| build_in(&d.0, csv, 5).unwrap_err().to_string();
    assert!(err(b"<html><body>Checking your browser</body></html>\n").contains("no RADIO_ID"));
    assert!(err(b"").contains("no RADIO_ID"), "empty");
    assert!(err(b"RADIO_ID,NAME\n1,X\n").contains("no RADIO_ID"));
    assert!(err(HEADER.as_bytes()).contains("no usable ID"));
    let long = format!("{HEADER}{}\n", "1".repeat(MAX_LINE_BYTES + 1));
    assert!(err(long.as_bytes()).contains("longer than"));
    // The whole long line in one chunk, with its newline.
    let e = build_in(&d.0, long.as_bytes(), 1 << 20).unwrap_err();
    assert!(matches!(e, BuildError::LineTooLong), "{e}");
    {
        // A long line that never ends.
        let mut b = Builder::new(&d.0, 0, "x").unwrap();
        b.push(HEADER.as_bytes()).unwrap();
        assert!(matches!(
            b.push(&vec![b'1'; MAX_LINE_BYTES + 1]),
            Err(BuildError::LineTooLong)
        ));
    }
    {
        let mut b = Builder::new(&d.0, 0, "x").unwrap();
        b.max_rows = 3;
        let rows = csv_rows(4);
        let e = b.push(rows.as_bytes()).unwrap_err();
        assert!(e.to_string().contains("more than"), "{e}");
    }
    // Every refused build left no temporary file behind.
    assert_eq!(std::fs::read_dir(&d.0).unwrap().count(), 0);
}

#[test]
fn regions_past_the_table_are_dropped() {
    let d = TempDir::new("regions");
    let mut csv = String::from(HEADER);
    let n = 65_536;
    for i in 0..n {
        writeln!(csv, "{},K{}A,,,,S{i},", i + 1, i % 1000).unwrap();
    }
    let (index, built) = install(&d.0, csv.as_bytes());
    assert_eq!(built.entries, n);
    assert_eq!(index.by_id(65_535).unwrap().unwrap().state, "S65534");
    assert_eq!(
        index.by_id(65_536).unwrap().unwrap().state,
        "",
        "no room left"
    );
}

#[test]
fn fields_are_cleaned_and_cut_at_a_character_boundary() {
    let d = TempDir::new("clean");
    let name = format!("{}é tail", "a".repeat(63));
    let csv = format!("{HEADER}1,K1A,{name},, Town ,,\n");
    let (index, _) = install(&d.0, csv.as_bytes());
    let c = index.by_id(1).unwrap().unwrap();
    assert_eq!(c.name, "a".repeat(63), "the 2-byte é doesn't fit");
    assert_eq!(c.city, "Town");
}

#[test]
fn callsign_keys() {
    assert_eq!(callsign_key("w1aw"), callsign_key("W1AW/M"));
    assert_eq!(callsign_key("GB7EU-L"), callsign_key("GB7EU"));
    assert_eq!(callsign_key("NZ0P Derek"), callsign_key("NZ0P"));
    assert!(callsign_key("A1") < callsign_key("B1"));
    assert_eq!(callsign_key("123456789"), None);
    assert_eq!(callsign_key("/M"), None);
    assert_eq!(callsign_key("K1*"), None);
}

/// Build a valid index of `n` rows and return its path and bytes.
fn valid_index(d: &TempDir, n: usize) -> (PathBuf, Vec<u8>) {
    let (_, built) = install(&d.0, csv_rows(n).as_bytes());
    drop(built);
    let path = d.0.join(INDEX_FILE);
    let bytes = std::fs::read(&path).unwrap();
    (path, bytes)
}

fn u64_at(b: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(b[at..at + 8].try_into().unwrap())
}

#[test]
fn open_checks_the_whole_file() {
    let d = TempDir::new("open");
    let (path, good) = valid_index(&d, 70);
    let (blob, ids, offs, calls, regions) = (
        72,
        u64_at(&good, 32),
        u64_at(&good, 40),
        u64_at(&good, 48),
        u64_at(&good, 56),
    );
    let damaged = |f: &dyn Fn(&mut Vec<u8>)| {
        let mut b = good.clone();
        f(&mut b);
        std::fs::write(&path, &b).unwrap();
        Index::open(&path).unwrap_err().to_string()
    };
    let put = |b: &mut Vec<u8>, at: u64, v: &[u8]| {
        let at = usize::try_from(at).unwrap();
        b[at..at + v.len()].copy_from_slice(v);
    };
    assert!(damaged(&|b| b.truncate(10)).contains("shorter than its header"));
    assert!(damaged(&|b| b[7] = b'2').contains("not an index of this version"));
    assert!(damaged(&|b| b.push(0)).contains("section sizes"));
    assert!(damaged(&|b| put(b, 8, &0u32.to_le_bytes())).contains("section sizes"));
    assert!(damaged(&|b| put(b, ids + 4, &1_000_000u32.to_le_bytes())).contains("out of order"));
    assert!(damaged(&|b| put(b, ids, &0u32.to_le_bytes())).contains("out of order"));
    assert!(damaged(&|b| put(b, offs, &u32::MAX.to_le_bytes())).contains("past the records"));
    assert!(damaged(&|b| put(b, calls, &u64::MAX.to_le_bytes())).contains("callsign entries"));
    assert!(damaged(&|b| put(b, calls + 8, &999u32.to_le_bytes())).contains("callsign entries"));
    // Region table: a length past its end, or bytes left over.
    assert!(damaged(&|b| put(b, regions, &[200])).contains("truncated record"));
    assert!(damaged(&|b| put(b, 16, &1u32.to_le_bytes())).contains("trailing bytes"));
    assert!(damaged(&|b| put(b, 16, &99u32.to_le_bytes())).contains("truncated record"));
    assert!(damaged(&|b| put(b, 64, &(1u64 << 25).to_le_bytes())).contains("section sizes"));
    // A region name that isn't UTF-8.
    assert!(damaged(&|b| put(b, regions + 1, &[0xff])).contains("not UTF-8"));
    // Records are checked when read.
    let read = |f: &dyn Fn(&mut Vec<u8>)| {
        let mut b = good.clone();
        f(&mut b);
        std::fs::write(&path, &b).unwrap();
        Index::open(&path)
            .unwrap()
            .by_id(1_000_000)
            .unwrap_err()
            .to_string()
    };
    assert!(read(&|b| put(b, blob, &[250])).contains("truncated record"));
    assert!(read(&|b| put(b, blob + 1, &[0xff])).contains("not UTF-8"));
    // Region number 6 of 3.
    assert!(
        read(&|b| put(b, blob + 1 + 4 + 1 + 5 + 1 + 5, &6u16.to_le_bytes()))
            .contains("unknown region")
    );
    std::fs::write(&path, &good).unwrap();
    assert!(Index::open(&path).is_ok());
    std::fs::remove_file(&path).unwrap();
    assert_eq!(
        Index::open(&path).unwrap_err().kind(),
        std::io::ErrorKind::NotFound
    );
}

#[test]
fn a_record_at_the_end_of_the_blob_without_its_region() {
    let d = TempDir::new("tail");
    let (path, good) = valid_index(&d, 1);
    // Shrink the blob by the region's 2 bytes and move every section up.
    let mut b = good[..72].to_vec();
    let blob_len = u64_at(&good, 24) - 2;
    b.extend_from_slice(&good[72..72 + usize::try_from(blob_len).unwrap()]);
    b.extend_from_slice(&good[72 + usize::try_from(blob_len).unwrap() + 2..]);
    for at in [24, 32, 40, 48, 56] {
        let v = u64_at(&good, at) - 2;
        b[at..at + 8].copy_from_slice(&v.to_le_bytes());
    }
    b[24..32].copy_from_slice(&blob_len.to_le_bytes());
    std::fs::write(&path, &b).unwrap();
    let index = Index::open(&path).unwrap();
    assert!(
        index
            .by_id(1_000_000)
            .unwrap_err()
            .to_string()
            .contains("truncated record")
    );
}

#[test]
fn temp_files_go_away_unless_installed() {
    let d = TempDir::new("temp");
    let (t, _) = TempFile::create(&d.0, "x").unwrap();
    let p = temp_path(&t);
    assert!(p.exists());
    drop(t);
    assert!(!p.exists());
    let (t, _) = TempFile::create(&d.0, "x").unwrap();
    let p = temp_path(&t);
    // A non-empty directory in the way: the rename fails, the file goes.
    std::fs::create_dir_all(d.0.join("busy/child")).unwrap();
    assert!(t.install(&d.0.join("busy")).is_err());
    assert!(!p.exists());
}

#[test]
fn lookup_cli_prints_results_and_timings() {
    let d = TempDir::new("cli");
    let _ = install(&d.0, csv_rows(100).as_bytes());
    let mut out = Vec::new();
    lookup_cli(
        &d.0,
        &["1000003".into(), "k2ab".into(), "42".into(), "bench".into()],
        &mut out,
    )
    .unwrap();
    let out = String::from_utf8(out).unwrap();
    assert!(out.contains(": 100 IDs, opened and checked in"), "{out}");
    assert!(
        out.contains("1000003: 1000003 K1AB Name1 City1, State1, Country ("),
        "{out}"
    );
    assert!(out.contains("k2ab: 1000006 K2AB"), "{out}");
    assert!(out.contains("42: not in the database"), "{out}");
    assert!(out.contains("bench: 10000 lookups (5000 found)"), "{out}");
    let err = lookup_cli(&d.0.join("none"), &["1".into()], &mut Vec::new()).unwrap_err();
    assert!(
        format!("{err:#}").contains("no usable DMR ID database"),
        "{err:#}"
    );
}

/// A writer that takes `0` more bytes, then fails.
struct Budget(usize);

impl std::io::Write for Budget {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        if buf.len() > self.0 {
            return Err(std::io::Error::other("full"));
        }
        self.0 -= buf.len();
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[test]
fn lookup_cli_reports_write_and_read_errors() {
    let d = TempDir::new("cli-errors");
    let _ = install(&d.0, csv_rows(100).as_bytes());
    let header = {
        let mut out = Vec::new();
        lookup_cli(&d.0, &[], &mut out).unwrap();
        out.len()
    };
    for (budget, query) in [
        (0, "1"),
        (header, "1000003"),
        (header, "42"),
        (header, "bench"),
    ] {
        let e = lookup_cli(&d.0, &[query.into()], &mut Budget(budget)).unwrap_err();
        assert_eq!(e.to_string(), "full", "{query}");
    }
    // A record that can't be read after the index opened.
    let path = d.0.join(INDEX_FILE);
    let mut b = std::fs::read(&path).unwrap();
    b[72] = 250;
    std::fs::write(&path, &b).unwrap();
    let e = lookup_cli(&d.0, &["1000000".into()], &mut Vec::new()).unwrap_err();
    assert!(e.to_string().contains("truncated record"), "{e}");
}

/// Measures the real `user.csv` (set `FSP_DMRID_CSV` to its path):
/// `cargo test -p ferrospot real_radioid_csv -- --ignored --nocapture`.
#[test]
#[ignore = "needs a downloaded user.csv"]
fn real_radioid_csv() {
    let Some(csv) = std::env::var_os("FSP_DMRID_CSV") else {
        return;
    };
    let rss = || {
        let status = std::fs::read_to_string("/proc/self/status").unwrap();
        status
            .lines()
            .filter(|l| l.starts_with("VmRSS") || l.starts_with("VmHWM"))
            .collect::<Vec<_>>()
            .join(" ")
    };
    let d = TempDir::new("real");
    let bytes = std::fs::read(csv).unwrap();
    println!("before: {}", rss());
    let start = std::time::Instant::now();
    let built = build_in(&d.0, &bytes, 16 * 1024).unwrap();
    println!(
        "built {} IDs ({} skipped) in {:?}; {}",
        built.entries,
        built.skipped,
        start.elapsed(),
        rss()
    );
    let size = |t: &TempFile| std::fs::metadata(t.path()).unwrap().len();
    println!(
        "index {} bytes, DMRIds.dat {} bytes",
        size(&built.index),
        size(&built.dat)
    );
    built.index.install(&d.0.join(INDEX_FILE)).unwrap();
    let mut out = Vec::new();
    lookup_cli(&d.0, &["3212661".into(), "bench".into()], &mut out).unwrap();
    print!("{}", String::from_utf8(out).unwrap());
    println!("after: {}", rss());
}
