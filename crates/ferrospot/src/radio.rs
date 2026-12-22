//! The radio's identity (#181 part A, decision 32): a stable `radio_id`
//! that a fleet hub (#45) and the feed tell radios apart by, generated once
//! and kept in the data directory.
//!
//! The id is 128 random bits written as 26 Crockford base-32 characters
//! (`0`-`9` and `A`-`Z` without I, L, O and U), in `FSP_RADIO_ID_FILE`
//! (default `/data/radio-id`, mode 0600, written atomically). It is read once
//! at start; the file is written only when it is missing or can't be used, so
//! it costs one small write in the radio's life (decision 22). It is not a
//! secret and is never a credential: pairing has its own (decision 33).
//! Deleting the file makes the hotspot a new radio at its next start.
//!
//! The display name is the host name for now (`Feed::set_host`).

use std::fmt;
use std::path::Path;

#[cfg(test)]
mod tests;

/// Characters in an id: 26 of 5 bits hold 128 (the first holds 3).
pub const LEN: usize = 26;

/// Crockford base 32, as the setup code (`auth/code.rs`).
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// A radio id in its canonical form: [`LEN`] upper-case characters of
/// [`ALPHABET`], the first `0`-`7`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RadioId(String);

impl RadioId {
    /// The id of 128 bits.
    pub fn from_bytes(bytes: [u8; 16]) -> Self {
        let n = u128::from_be_bytes(bytes);
        let id = (0..LEN)
            .rev()
            .map(|i| {
                let digit = (n >> (5 * i)).to_le_bytes()[0] & 31;
                char::from(ALPHABET[usize::from(digit)])
            })
            .collect();
        Self(id)
    }

    /// A new id from the system's secure random source.
    pub fn random() -> Self {
        Self::from_bytes(crate::auth::random_bytes::<16>().unwrap_or_else(|_| fallback_bytes()))
    }

    /// The id in `text` (surrounding white space and lower case allowed),
    /// or `None` when it isn't one.
    pub fn parse(text: &str) -> Option<Self> {
        let text = text.trim();
        if text.len() != LEN {
            return None;
        }
        let mut n: u128 = 0;
        for (i, c) in text.bytes().enumerate() {
            let c = c.to_ascii_uppercase();
            let digit = ALPHABET.iter().zip(0u8..).find(|(a, _)| **a == c)?.1;
            // More than 128 bits.
            if i == 0 && digit > 7 {
                return None;
            }
            n = (n << 5) | u128::from(digit);
        }
        Some(Self::from_bytes(n.to_be_bytes()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for RadioId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// 128 bits for when the secure random source fails (it doesn't on Linux
/// once the kernel has seeded it): the id is not a secret, it only has to
/// differ from other radios'.
fn fallback_bytes() -> [u8; 16] {
    use std::hash::{BuildHasher as _, RandomState};
    let now = std::time::SystemTime::now();
    let a = RandomState::new().hash_one(now);
    let b = RandomState::new().hash_one((now, std::process::id()));
    let mut out = [0; 16];
    out[..8].copy_from_slice(&a.to_be_bytes());
    out[8..].copy_from_slice(&b.to_be_bytes());
    out
}

/// What [`resolve`] found in the file and did.
#[derive(Debug, PartialEq, Eq)]
enum Outcome {
    /// The file held an id.
    Kept,
    /// No file yet: a new id, saved.
    Created,
    /// The file couldn't be used (why): a new id, saved.
    Replaced(String),
    /// A new id that couldn't be saved (`error`), after the old file couldn't
    /// be used (`why`) if there was one: this run only.
    Unsaved { why: Option<String>, error: String },
    /// The file is there but can't be read (why): a new id for this run only,
    /// and the file is left as it is, so fixing its permissions (or the card)
    /// brings the old id back. Never replaced, or the hotspot would turn into
    /// a new radio for good (decision 32).
    Unread(String),
}

/// The id in `path`, or a new one from `fresh` saved there.
fn resolve(path: &Path, fresh: impl FnOnce() -> RadioId) -> (RadioId, Outcome) {
    let why = match std::fs::read_to_string(path) {
        Ok(text) => match RadioId::parse(&text) {
            Some(id) => return (id, Outcome::Kept),
            None => Some("it doesn't hold a radio id".to_owned()),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        // Read, but not text: not an id, so it is replaced like any other.
        Err(e) if e.kind() == std::io::ErrorKind::InvalidData => Some(e.to_string()),
        Err(e) => return (fresh(), Outcome::Unread(e.to_string())),
    };
    let id = fresh();
    let outcome = match crate::apply::write_private(path, format!("{id}\n").as_bytes()) {
        Ok(()) => why.map_or(Outcome::Created, Outcome::Replaced),
        Err(e) => Outcome::Unsaved {
            why,
            error: e.to_string(),
        },
    };
    (id, outcome)
}

/// The log line for `outcome`, and whether it is a warning; `None` when
/// there is nothing to say.
fn message(outcome: &Outcome) -> Option<(bool, String)> {
    match outcome {
        Outcome::Kept => None,
        Outcome::Created => Some((false, "new radio id saved".to_owned())),
        Outcome::Replaced(why) => Some((
            true,
            format!(
                "the radio id file can't be used ({why}): a new id is saved, so a fleet hub \
                 sees this hotspot as a new radio"
            ),
        )),
        Outcome::Unsaved { why, error } => {
            let before = why.as_ref().map_or_else(String::new, |w| {
                format!("the radio id file can't be used ({w}), and ")
            });
            Some((
                true,
                format!(
                    "{before}a new radio id can't be saved ({error}): it lasts until the next \
                     restart. Make the data directory writable to keep it"
                ),
            ))
        }
        Outcome::Unread(why) => Some((
            true,
            format!(
                "the radio id file can't be read ({why}): this run uses a new id until the \
                 next restart, and the file is left as it is. Fix its permissions to keep the id"
            ),
        )),
    }
}

/// This radio's id: from `path`, or new and saved there. Never fails: an id
/// that can't be saved is used for this run, with one warning.
pub fn load(path: &Path) -> RadioId {
    let (id, outcome) = resolve(path, RadioId::random);
    match message(&outcome) {
        Some((true, m)) => tracing::warn!(file = %path.display(), radio_id = %id, "{m}"),
        Some((false, m)) => tracing::info!(file = %path.display(), radio_id = %id, "{m}"),
        None => {}
    }
    id
}
