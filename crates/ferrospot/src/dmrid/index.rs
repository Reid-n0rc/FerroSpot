//! The DMR ID index on disk (`dmrids.idx`) and the streaming builder that
//! makes it, together with MMDVM-Host's `DMRIds.dat`, from `RadioID.net`'s
//! `user.csv` while it downloads.
//!
//! The index is read with positioned reads, never loaded: a lookup by ID
//! reads one 256-byte block of IDs, one offset and one record, so the
//! database costs the server about 30 KB of memory (the first ID of every
//! block, and the state/country table) whatever its size (NFR-1).
//!
//! Layout, little-endian, version 1:
//!
//! | Offset | Size | Contents |
//! |---|---|---|
//! | 0 | 72 | header: magic `FSPDMRI1`, `count`, `calls`, `regions`, 0 (u32), then `blob_len`, `ids_off`, `offs_off`, `calls_off`, `regions_off`, `regions_len` (u64) |
//! | 72 | `blob_len` | records: callsign, first name, city (each a length byte and UTF-8), region (u16, `u16::MAX` = none) |
//! | `ids_off` | 4 × `count` | IDs, strictly increasing |
//! | `offs_off` | 4 × `count` | each ID's record offset in the blob |
//! | `calls_off` | 12 × `calls` | (callsign key u64, entry u32), sorted by key then ID: the base callsign (before `/` or `-`, at most 8 characters) packed big-endian |
//! | `regions_off` | `regions_len` | `regions` × (state, country), each a length byte and UTF-8 |

use std::borrow::Cow;
use std::collections::HashMap;
use std::fs::File;
use std::io::{self, BufWriter, Seek as _, SeekFrom, Write as _};
use std::os::unix::fs::FileExt as _;
use std::path::{Path, PathBuf};

use super::Caller;

const MAGIC: &[u8; 8] = b"FSPDMRI1";
const HEADER_BYTES: usize = 72;
const HEADER_LEN: u64 = HEADER_BYTES as u64;
/// IDs per block of the in-memory sparse index.
const BLOCK: usize = 64;
/// Longest field kept, in bytes (cut at a character boundary).
const MAX_FIELD_BYTES: usize = 64;
/// Longest callsign kept: `4X1BY/M` and `GB7EU-L` are in the database.
const MAX_CALLSIGN_BYTES: usize = 12;
/// Longest record: three length bytes, callsign, two fields and the region.
const MAX_RECORD: usize = 3 + MAX_CALLSIGN_BYTES + 2 * MAX_FIELD_BYTES + 2;
/// A line longer than this means the file is not the expected CSV.
pub const MAX_LINE_BYTES: usize = 4096;
/// Far above the ~320,000 IDs `RadioID.net` lists in 2026.
pub const MAX_ROWS: usize = 4_000_000;
const NO_REGION: u16 = u16::MAX;
/// DMR IDs are 24 bits.
const MAX_ID: u32 = 16_777_215;

/// Why a download could not be turned into an index.
#[derive(Debug, thiserror::Error)]
pub enum BuildError {
    #[error(
        "the file is not a RadioID user list: its first line has no RADIO_ID and CALLSIGN columns"
    )]
    NoHeader,
    #[error("the file is not a RadioID user list: a line is longer than {MAX_LINE_BYTES} bytes")]
    LineTooLong,
    #[error("the file lists more than {MAX_ROWS} IDs")]
    TooManyRows,
    #[error("the file lists no usable ID")]
    Empty,
    #[error("{bad} of {rows} lines have no valid DMR ID or callsign")]
    TooManyInvalid { bad: usize, rows: usize },
    #[error("writing the index: {0}")]
    Io(#[from] io::Error),
}

/// Column positions from the header line.
#[derive(Debug, Clone, Copy)]
struct Columns {
    id: usize,
    callsign: usize,
    name: Option<usize>,
    city: Option<usize>,
    state: Option<usize>,
    country: Option<usize>,
}

impl Columns {
    fn from_header(line: &str) -> Option<Self> {
        let names: Vec<String> = fields(line.trim_start_matches('\u{feff}'))
            .iter()
            .map(|f| f.trim().to_ascii_uppercase())
            .collect();
        let at = |n: &str| names.iter().position(|c| c == n);
        Some(Self {
            id: at("RADIO_ID")?,
            callsign: at("CALLSIGN")?,
            name: at("FIRST_NAME"),
            city: at("CITY"),
            state: at("STATE"),
            country: at("COUNTRY"),
        })
    }
}

/// The fields of one CSV line: separated by commas, optionally in double
/// quotes with `""` for a quote inside.
fn fields(line: &str) -> Vec<Cow<'_, str>> {
    let mut out = Vec::with_capacity(8);
    let mut rest = line;
    loop {
        if let Some(quoted) = rest.strip_prefix('"') {
            let mut value = String::new();
            let mut chars = quoted.char_indices();
            let mut end = quoted.len();
            while let Some((i, c)) = chars.next() {
                if c != '"' {
                    value.push(c);
                } else if quoted[i + 1..].starts_with('"') {
                    value.push('"');
                    chars.next();
                } else {
                    end = i + 1;
                    break;
                }
            }
            out.push(Cow::Owned(value));
            // Anything between the closing quote and the comma is dropped.
            match quoted[end..].find(',') {
                Some(i) => rest = &quoted[end + i + 1..],
                None => return out,
            }
        } else {
            let Some(i) = rest.find(',') else {
                out.push(Cow::Borrowed(rest));
                return out;
            };
            out.push(Cow::Borrowed(&rest[..i]));
            rest = &rest[i + 1..];
        }
    }
}

/// A field with control characters (tabs too) turned into spaces and no
/// surrounding spaces, cut to `max` bytes at a character boundary.
fn clean(s: &str, max: usize) -> String {
    let mut out: String = s
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let trimmed = out.trim();
    if trimmed.len() != out.len() {
        out = trimmed.to_owned();
    }
    if out.len() > max {
        let mut end = max;
        while !out.is_char_boundary(end) {
            end -= 1;
        }
        out.truncate(end);
        out.truncate(out.trim_end().len());
    }
    out
}

/// A callsign as the index stores it: upper case, letters and digits plus
/// `/` and `-` for suffixes, at most 12 bytes.
fn clean_callsign(s: &str) -> Option<String> {
    let cs = s.trim().to_ascii_uppercase();
    let ok = (1..=MAX_CALLSIGN_BYTES).contains(&cs.len())
        && cs
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'/' || b == b'-')
        && cs.as_bytes()[0].is_ascii_alphanumeric();
    ok.then_some(cs)
}

/// The base callsign (before `/`, `-` or a space), packed big-endian into a
/// key; `None` unless it is 1 to 8 letters and digits.
pub fn callsign_key(callsign: &str) -> Option<u64> {
    let base = callsign
        .trim()
        .split(['/', '-', ' '])
        .next()
        .unwrap_or_default();
    if !(1..=8).contains(&base.len()) || !base.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return None;
    }
    let mut key = [0u8; 8];
    for (k, b) in key.iter_mut().zip(base.bytes()) {
        *k = b.to_ascii_uppercase();
    }
    Some(u64::from_be_bytes(key))
}

fn push_field(blob: &mut Vec<u8>, s: &str) {
    // Fields are at most MAX_FIELD_BYTES (64), so the length fits a byte.
    blob.push(u8::try_from(s.len()).unwrap_or(u8::MAX));
    blob.extend_from_slice(s.as_bytes());
}

/// A temporary file next to its destination, removed unless installed.
#[derive(Debug)]
pub struct TempFile {
    path: Option<PathBuf>,
}

impl TempFile {
    /// Create `<dir>/.<name>.<random>` (mode 0644, must not exist).
    pub fn create(dir: &Path, name: &str) -> io::Result<(Self, File)> {
        use std::hash::{BuildHasher as _, Hasher as _, RandomState};
        use std::os::unix::fs::OpenOptionsExt as _;
        let id = RandomState::new().build_hasher().finish();
        let path = dir.join(format!(".{name}.{id:016x}"));
        let file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o644)
            .open(&path)?;
        Ok((Self { path: Some(path) }, file))
    }

    #[cfg(test)]
    pub fn path(&self) -> &Path {
        self.path.as_deref().unwrap_or(Path::new(""))
    }

    /// Rename over `dest` (atomic on the same filesystem).
    pub fn install(mut self, dest: &Path) -> io::Result<()> {
        let path = self.path.take().unwrap_or_default();
        std::fs::rename(&path, dest).inspect_err(|_| {
            let _ = std::fs::remove_file(&path);
        })
    }
}

impl Drop for TempFile {
    fn drop(&mut self) {
        if let Some(path) = self.path.take() {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// The result of a build: both files, still temporary.
#[derive(Debug)]
pub struct Built {
    pub index: TempFile,
    pub dat: TempFile,
    /// IDs in the index.
    pub entries: usize,
    /// Lines skipped: no valid ID or callsign, or an ID listed twice.
    pub skipped: usize,
}

/// Builds the index and `DMRIds.dat` from the CSV, chunk by chunk, so the
/// download never sits in memory: only the IDs, offsets and callsign keys do
/// (about 20 bytes per ID, 6.5 MB for today's database, freed at the end).
#[derive(Debug)]
pub struct Builder {
    index_tmp: TempFile,
    index: BufWriter<File>,
    dat_tmp: TempFile,
    dat: BufWriter<File>,
    columns: Option<Columns>,
    line: Vec<u8>,
    blob_len: u64,
    record: Vec<u8>,
    ids: Vec<u32>,
    offs: Vec<u32>,
    keys: Vec<(u64, u32)>,
    regions: HashMap<(String, String), u16>,
    region_list: Vec<(String, String)>,
    rows: usize,
    bad: usize,
    sorted: bool,
    /// [`MAX_ROWS`]; lowered by the tests.
    pub(super) max_rows: usize,
}

impl Builder {
    /// Start a build in `dir`. `expected` (the last build's count) sizes the
    /// tables up front; `banner` is the comment on `DMRIds.dat`'s first line.
    pub fn new(dir: &Path, expected: usize, banner: &str) -> io::Result<Self> {
        let (index_tmp, index) = TempFile::create(dir, "dmrids.idx")?;
        let (dat_tmp, dat) = TempFile::create(dir, "DMRIds.dat")?;
        let mut index = BufWriter::with_capacity(64 * 1024, index);
        index.write_all(&[0; HEADER_BYTES])?;
        let mut dat = BufWriter::with_capacity(64 * 1024, dat);
        // MMDVM-Host takes its column list from the first line when it names
        // them, and otherwise reads ID, callsign and first name; lines
        // starting with `#` are skipped.
        writeln!(dat, "# {}", clean(banner, 200))?;
        let expected = expected.min(MAX_ROWS);
        Ok(Self {
            index_tmp,
            index,
            dat_tmp,
            dat,
            columns: None,
            line: Vec::with_capacity(256),
            blob_len: 0,
            record: Vec::with_capacity(MAX_RECORD),
            ids: Vec::with_capacity(expected),
            offs: Vec::with_capacity(expected),
            keys: Vec::with_capacity(expected),
            regions: HashMap::new(),
            region_list: Vec::new(),
            rows: 0,
            bad: 0,
            sorted: true,
            max_rows: MAX_ROWS,
        })
    }

    /// Feed the next chunk of the download.
    pub fn push(&mut self, mut chunk: &[u8]) -> Result<(), BuildError> {
        while let Some(i) = chunk.iter().position(|&b| b == b'\n') {
            if self.line.len() + i > MAX_LINE_BYTES {
                return Err(BuildError::LineTooLong);
            }
            self.line.extend_from_slice(&chunk[..i]);
            chunk = &chunk[i + 1..];
            let line = std::mem::take(&mut self.line);
            let result = self.row(&line);
            self.line = line;
            self.line.clear();
            result?;
        }
        if self.line.len() + chunk.len() > MAX_LINE_BYTES {
            return Err(BuildError::LineTooLong);
        }
        self.line.extend_from_slice(chunk);
        Ok(())
    }

    fn row(&mut self, raw: &[u8]) -> Result<(), BuildError> {
        let text = String::from_utf8_lossy(raw);
        let line = text.trim_end_matches('\r');
        let Some(cols) = self.columns else {
            self.columns = Some(Columns::from_header(line).ok_or(BuildError::NoHeader)?);
            return Ok(());
        };
        if line.trim().is_empty() {
            return Ok(());
        }
        self.rows += 1;
        if self.rows > self.max_rows {
            return Err(BuildError::TooManyRows);
        }
        let f = fields(line);
        let get = |i: Option<usize>| i.and_then(|i| f.get(i)).map_or("", |s| s.as_ref());
        let id = get(Some(cols.id))
            .trim()
            .parse::<u32>()
            .ok()
            .filter(|id| (1..=MAX_ID).contains(id));
        let (Some(id), Some(callsign)) = (id, clean_callsign(get(Some(cols.callsign)))) else {
            self.bad += 1;
            return Ok(());
        };
        if let Some(&last) = self.ids.last() {
            if id == last {
                self.bad += 1;
                return Ok(());
            }
            self.sorted &= id > last;
        }
        // MMDVM-Host splits DMRIds.dat at commas and tabs.
        let name = clean(get(cols.name), MAX_FIELD_BYTES).replace([',', '\t'], " ");
        let city = clean(get(cols.city), MAX_FIELD_BYTES);
        let region = self.region(
            clean(get(cols.state), MAX_FIELD_BYTES),
            clean(get(cols.country), MAX_FIELD_BYTES),
        );
        writeln!(self.dat, "{id}\t{callsign}\t{name}")?;
        self.record.clear();
        push_field(&mut self.record, &callsign);
        push_field(&mut self.record, &name);
        push_field(&mut self.record, &city);
        self.record.extend_from_slice(&region.to_le_bytes());
        let off = u32::try_from(self.blob_len).map_err(|_| BuildError::TooManyRows)?;
        self.index.write_all(&self.record)?;
        self.blob_len += self.record.len() as u64;
        let entry = u32::try_from(self.ids.len()).map_err(|_| BuildError::TooManyRows)?;
        if let Some(key) = callsign_key(&callsign) {
            self.keys.push((key, entry));
        }
        self.ids.push(id);
        self.offs.push(off);
        Ok(())
    }

    fn region(&mut self, state: String, country: String) -> u16 {
        if state.is_empty() && country.is_empty() {
            return NO_REGION;
        }
        if let Some(&r) = self.regions.get(&(state.clone(), country.clone())) {
            return r;
        }
        // The last value, NO_REGION, means none: past it, regions are lost.
        let r = u16::try_from(self.region_list.len()).unwrap_or(NO_REGION);
        if r == NO_REGION {
            return NO_REGION;
        }
        self.region_list.push((state.clone(), country.clone()));
        self.regions.insert((state, country), r);
        r
    }

    /// Finish both files. Refuses an empty list and one where more than a
    /// tenth of the lines are unusable (the format changed).
    pub fn finish(mut self) -> Result<Built, BuildError> {
        let last = std::mem::take(&mut self.line);
        if !last.is_empty() {
            self.row(&last)?;
        }
        if self.columns.is_none() {
            return Err(BuildError::NoHeader);
        }
        if self.ids.is_empty() {
            return Err(BuildError::Empty);
        }
        if self.bad * 10 > self.rows {
            return Err(BuildError::TooManyInvalid {
                bad: self.bad,
                rows: self.rows,
            });
        }
        let mut skipped = self.bad;
        if !self.sorted {
            skipped += self.sort();
        }
        // Sorted by key, then by ID (entries are in ID order now).
        self.keys.sort_unstable();
        let n = self.ids.len() as u64;
        let calls = self.keys.len() as u64;
        let ids_off = HEADER_LEN + self.blob_len;
        let offs_off = ids_off + 4 * n;
        let calls_off = offs_off + 4 * n;
        let regions_off = calls_off + 12 * calls;
        for id in &self.ids {
            self.index.write_all(&id.to_le_bytes())?;
        }
        for off in &self.offs {
            self.index.write_all(&off.to_le_bytes())?;
        }
        for (key, entry) in &self.keys {
            self.index.write_all(&key.to_le_bytes())?;
            self.index.write_all(&entry.to_le_bytes())?;
        }
        let mut regions_len = 0u64;
        for (state, country) in &self.region_list {
            let mut r = Vec::with_capacity(2 + state.len() + country.len());
            push_field(&mut r, state);
            push_field(&mut r, country);
            self.index.write_all(&r)?;
            regions_len += r.len() as u64;
        }
        let mut header = Vec::with_capacity(HEADER_BYTES);
        header.extend_from_slice(MAGIC);
        for v in [n, calls, self.region_list.len() as u64] {
            header.extend_from_slice(&u32::try_from(v).unwrap_or(u32::MAX).to_le_bytes());
        }
        header.extend_from_slice(&[0; 4]);
        for v in [
            self.blob_len,
            ids_off,
            offs_off,
            calls_off,
            regions_off,
            regions_len,
        ] {
            header.extend_from_slice(&v.to_le_bytes());
        }
        let mut file = self
            .index
            .into_inner()
            .map_err(io::IntoInnerError::into_error)?;
        file.seek(SeekFrom::Start(0))?;
        file.write_all(&header)?;
        file.sync_all()?;
        let dat = self
            .dat
            .into_inner()
            .map_err(io::IntoInnerError::into_error)?;
        dat.sync_all()?;
        Ok(Built {
            index: self.index_tmp,
            dat: self.dat_tmp,
            entries: self.ids.len(),
            skipped,
        })
    }

    /// Sort the entries by ID when the file wasn't; drop repeated IDs (the
    /// first one listed stays). Returns how many were dropped.
    fn sort(&mut self) -> usize {
        let mut order: Vec<u32> = (0..u32::try_from(self.ids.len()).unwrap_or(u32::MAX)).collect();
        order.sort_by_key(|&e| (self.ids[e as usize], e));
        let mut new_entry = vec![u32::MAX; self.ids.len()];
        let mut ids = Vec::with_capacity(self.ids.len());
        let mut offs = Vec::with_capacity(self.ids.len());
        for e in order {
            let id = self.ids[e as usize];
            if ids.last() == Some(&id) {
                continue;
            }
            new_entry[e as usize] = u32::try_from(ids.len()).unwrap_or(u32::MAX);
            ids.push(id);
            offs.push(self.offs[e as usize]);
        }
        let dropped = self.ids.len() - ids.len();
        self.ids = ids;
        self.offs = offs;
        self.keys.retain_mut(|(_, entry)| {
            *entry = new_entry[*entry as usize];
            *entry != u32::MAX
        });
        dropped
    }
}

fn invalid(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, format!("DMR ID index: {what}"))
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    let mut v = [0; 4];
    v.copy_from_slice(&b[at..at + 4]);
    u32::from_le_bytes(v)
}

fn u64_at(b: &[u8], at: usize) -> u64 {
    let mut v = [0; 8];
    v.copy_from_slice(&b[at..at + 8]);
    u64::from_le_bytes(v)
}

/// Reads length-prefixed fields from a record.
struct Fields<'a>(&'a [u8]);

impl Fields<'_> {
    fn next(&mut self) -> io::Result<String> {
        let (&len, rest) = self
            .0
            .split_first()
            .ok_or_else(|| invalid("truncated record"))?;
        let len = usize::from(len);
        let bytes = rest.get(..len).ok_or_else(|| invalid("truncated record"))?;
        self.0 = &rest[len..];
        std::str::from_utf8(bytes)
            .map(str::to_owned)
            .map_err(|_| invalid("a field is not UTF-8"))
    }
}

/// An open, checked index.
#[derive(Debug)]
pub struct Index {
    file: File,
    count: usize,
    calls: usize,
    blob_len: u64,
    ids_off: u64,
    offs_off: u64,
    calls_off: u64,
    /// The first ID of every block of [`BLOCK`] IDs.
    sparse: Vec<u32>,
    regions: Vec<(String, String)>,
}

impl Index {
    /// Open `path` and check all of it: sizes, ID order, offsets, callsign
    /// entries and the region table. Reads the file once (about 10 MB).
    pub fn open(path: &Path) -> io::Result<Self> {
        let file = File::open(path)?;
        let len = file.metadata()?.len();
        let mut h = [0u8; HEADER_BYTES];
        file.read_exact_at(&mut h, 0)
            .map_err(|_| invalid("shorter than its header"))?;
        if &h[..8] != MAGIC {
            return Err(invalid("not an index of this version"));
        }
        let count = u32_at(&h, 8) as usize;
        let calls = u32_at(&h, 12) as usize;
        let region_count = u32_at(&h, 16) as usize;
        let [
            blob_len,
            ids_off,
            offs_off,
            calls_off,
            regions_off,
            regions_len,
        ] = [24, 32, 40, 48, 56, 64].map(|at| u64_at(&h, at));
        let n = count as u64;
        let sizes_ok = ids_off == HEADER_LEN + blob_len
            && offs_off == ids_off + 4 * n
            && calls_off == offs_off + 4 * n
            && regions_off == calls_off + 12 * calls as u64
            && regions_off.checked_add(regions_len) == Some(len)
            && calls <= count
            && count > 0
            && u32::try_from(blob_len).is_ok()
            && regions_len <= 1 << 24;
        if !sizes_ok {
            return Err(invalid("section sizes don't match the file"));
        }
        let mut sparse = Vec::with_capacity(count.div_ceil(BLOCK));
        let mut last = 0u32;
        let mut i = 0usize;
        read_section(&file, ids_off, 4 * n, |chunk| {
            for c in chunk.as_chunks::<4>().0 {
                let id = u32_at(c, 0);
                if (id <= last && i > 0) || id == 0 {
                    return Err(invalid("IDs out of order"));
                }
                if i.is_multiple_of(BLOCK) {
                    sparse.push(id);
                }
                last = id;
                i += 1;
            }
            Ok(())
        })?;
        read_section(&file, offs_off, 4 * n, |chunk| {
            if chunk
                .as_chunks::<4>()
                .0
                .iter()
                .any(|c| u64::from(u32_at(c, 0)) >= blob_len)
            {
                return Err(invalid("a record offset is past the records"));
            }
            Ok(())
        })?;
        let mut last_key = 0u64;
        read_section(&file, calls_off, 12 * calls as u64, |chunk| {
            for c in chunk.as_chunks::<12>().0 {
                let key = u64_at(c, 0);
                if key < last_key || u32_at(c, 8) as usize >= count {
                    return Err(invalid("callsign entries out of order"));
                }
                last_key = key;
            }
            Ok(())
        })?;
        let mut table = vec![0u8; usize::try_from(regions_len).unwrap_or(0)];
        file.read_exact_at(&mut table, regions_off)
            .map_err(|_| invalid("truncated region table"))?; // coverage: ignore the sizes were checked against the file's length above
        let mut fields = Fields(&table);
        let mut regions = Vec::with_capacity(region_count);
        for _ in 0..region_count {
            regions.push((fields.next()?, fields.next()?));
        }
        if !fields.0.is_empty() {
            return Err(invalid("trailing bytes after the region table"));
        }
        Ok(Self {
            file,
            count,
            calls,
            blob_len,
            ids_off,
            offs_off,
            calls_off,
            sparse,
            regions,
        })
    }

    /// Number of IDs.
    pub fn len(&self) -> usize {
        self.count
    }

    /// The ID of entry `i` (entries are in ID order).
    pub fn id_at(&self, i: usize) -> io::Result<u32> {
        if i >= self.count {
            return Err(invalid("no such entry"));
        }
        self.read_u32(self.ids_off + 4 * i as u64)
    }

    fn read_u32(&self, at: u64) -> io::Result<u32> {
        let mut b = [0u8; 4];
        self.file.read_exact_at(&mut b, at)?;
        Ok(u32::from_le_bytes(b))
    }

    /// Entry `i`'s caller, with `id`.
    fn caller(&self, i: usize, id: u32) -> io::Result<Caller> {
        let off = u64::from(self.read_u32(self.offs_off + 4 * i as u64)?);
        let len = (self.blob_len - off).min(MAX_RECORD as u64);
        let mut rec = vec![0u8; usize::try_from(len).unwrap_or(MAX_RECORD)];
        self.file.read_exact_at(&mut rec, HEADER_LEN + off)?;
        let mut f = Fields(&rec);
        let callsign = f.next()?;
        let name = f.next()?;
        let city = f.next()?;
        let region =
            f.0.get(..2)
                .map(|r| u16::from_le_bytes([r[0], r[1]]))
                .ok_or_else(|| invalid("truncated record"))?;
        let (state, country) = match region {
            NO_REGION => (String::new(), String::new()),
            r => self
                .regions
                .get(usize::from(r))
                .cloned()
                .ok_or_else(|| invalid("unknown region"))?,
        };
        Ok(Caller {
            id,
            callsign,
            name,
            city,
            state,
            country,
        })
    }

    /// The caller with DMR ID `id`.
    pub fn by_id(&self, id: u32) -> io::Result<Option<Caller>> {
        let block = self.sparse.partition_point(|&first| first <= id);
        let Some(b) = block.checked_sub(1) else {
            return Ok(None);
        };
        let start = b * BLOCK;
        let end = (start + BLOCK).min(self.count);
        let mut ids = vec![0u8; 4 * (end - start)];
        self.file
            .read_exact_at(&mut ids, self.ids_off + 4 * start as u64)?;
        let found = ids
            .as_chunks::<4>()
            .0
            .iter()
            .map(|c| u32_at(c, 0))
            .collect::<Vec<_>>()
            .binary_search(&id);
        match found {
            Ok(i) => self.caller(start + i, id).map(Some),
            Err(_) => Ok(None),
        }
    }

    /// The caller with this callsign (its base, before `/` or `-`, in any
    /// case); the lowest ID when the callsign has several.
    pub fn by_callsign(&self, callsign: &str) -> io::Result<Option<Caller>> {
        let Some(key) = callsign_key(callsign) else {
            return Ok(None);
        };
        let entry_at = |i: usize| -> io::Result<(u64, u32)> {
            let mut b = [0u8; 12];
            self.file
                .read_exact_at(&mut b, self.calls_off + 12 * i as u64)?;
            Ok((u64_at(&b, 0), u32_at(&b, 8)))
        };
        let (mut lo, mut hi) = (0, self.calls);
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            if entry_at(mid)?.0 < key {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        if lo == self.calls {
            return Ok(None);
        }
        let (k, entry) = entry_at(lo)?;
        if k != key {
            return Ok(None);
        }
        let i = entry as usize;
        let id = self.read_u32(self.ids_off + 4 * i as u64)?;
        self.caller(i, id).map(Some)
    }

    /// Every entry as a `DMRIds.dat` line, for re-rendering that file when
    /// it went missing.
    pub fn write_dat(&self, out: &mut impl io::Write, banner: &str) -> io::Result<()> {
        writeln!(out, "# {}", clean(banner, 200))?;
        let mut ids = Vec::with_capacity(4 * BLOCK);
        for start in (0..self.count).step_by(BLOCK) {
            let end = (start + BLOCK).min(self.count);
            ids.resize(4 * (end - start), 0);
            self.file
                .read_exact_at(&mut ids, self.ids_off + 4 * start as u64)?;
            for (j, c) in ids.as_chunks::<4>().0.iter().enumerate() {
                let c = self.caller(start + j, u32_at(c, 0))?;
                writeln!(out, "{}\t{}\t{}", c.id, c.callsign, c.name)?;
            }
        }
        Ok(())
    }
}

/// Read `len` bytes at `off` in chunks (a multiple of 4 and of 12 bytes).
fn read_section(
    file: &File,
    off: u64,
    len: u64,
    mut f: impl FnMut(&[u8]) -> io::Result<()>,
) -> io::Result<()> {
    const CHUNK: u64 = 12 * 4096;
    let mut buf = vec![0u8; usize::try_from(len.min(CHUNK)).unwrap_or(0)];
    let mut done = 0;
    while done < len {
        let n = usize::try_from((len - done).min(CHUNK)).unwrap_or(0);
        file.read_exact_at(&mut buf[..n], off + done)
            .map_err(|_| invalid("truncated section"))?; // coverage: ignore the sizes were checked against the file's length first
        f(&buf[..n])?;
        done += n as u64;
    }
    Ok(())
}
