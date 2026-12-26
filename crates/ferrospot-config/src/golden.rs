//! Golden files for tests: one checked-in file per test or fixture, compared
//! byte for byte with what the code makes now (#816).
//!
//! `UPDATE_GOLDEN=1 cargo test --workspace` writes every golden file from the
//! code; review the diff before committing it. A stale or missing file fails
//! with its path and that command, so nobody has to merge one by hand. The
//! `ferrospot` crate includes this file too (`#[path]`), so both crates fail
//! the same way.

use std::path::{Component, Path, PathBuf};

/// The one command that rewrites every golden file.
pub const UPDATE: &str = "UPDATE_GOLDEN=1 cargo test --workspace";

/// `path` relative to this crate (`crates/<crate>/`), as the tests name it.
pub fn file(relative: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join(relative)
}

/// Checks `actual` against the golden file at `path`, after writing it there
/// when `UPDATE_GOLDEN` is set.
pub fn check(path: impl AsRef<Path>, actual: &str) {
    check_with(
        path.as_ref(),
        actual,
        std::env::var_os("UPDATE_GOLDEN").is_some(),
    );
}

/// [`check`] with the update switch passed in, so its own tests don't depend
/// on the environment.
pub fn check_with(path: &Path, actual: &str, update: bool) {
    if update {
        // coverage: ignore-start runs only with UPDATE_GOLDEN=1
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).expect("creates the golden file's directory");
        }
        std::fs::write(path, actual).expect("writes the golden file");
        // coverage: ignore-end
    }
    let want = std::fs::read_to_string(path).unwrap_or_default();
    assert_eq!(
        actual,
        want,
        "{} is stale or missing: run `{UPDATE}` and review the diff",
        shown(path).display()
    );
}

/// `path` from the repository root, `..` resolved, for the failure message.
fn shown(path: &Path) -> PathBuf {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let tidy = |p: &Path| {
        p.components().fold(PathBuf::new(), |mut out, c| {
            match c {
                Component::ParentDir => {
                    out.pop();
                }
                Component::CurDir => {}
                c => out.push(c),
            }
            out
        })
    };
    let (path, root) = (tidy(path), tidy(&root));
    path.strip_prefix(&root)
        .map_or(path.clone(), Path::to_path_buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str, text: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("golden-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("file.txt");
        std::fs::write(&path, text).unwrap();
        path
    }

    #[test]
    fn a_matching_file_passes() {
        check_with(&temp("same", "a\n"), "a\n", false);
    }

    #[test]
    #[should_panic(expected = "is stale or missing: run `UPDATE_GOLDEN=1 cargo test --workspace`")]
    fn a_stale_file_names_the_update_command() {
        check_with(&temp("stale", "old\n"), "new\n", false);
    }

    #[test]
    #[should_panic(expected = "/tests/golden/nope.ini is stale or missing")]
    fn a_missing_file_fails_with_its_path() {
        check_with(&file("tests/golden/nope.ini"), "x", false);
    }

    #[test]
    fn paths_outside_the_crate_are_shown_from_the_root() {
        let path = file("../../web/src/fixtures/x.json");
        assert_eq!(shown(&path), Path::new("web/src/fixtures/x.json"));
        let outside = Path::new("/elsewhere/../x");
        assert_eq!(shown(outside), Path::new("/x"));
        // `components()` drops a `.` inside a path; only a leading one is left.
        assert_eq!(shown(Path::new("./x")), Path::new("x"));
    }
}
