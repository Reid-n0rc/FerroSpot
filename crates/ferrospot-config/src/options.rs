//! Secrets inside a network's free-form `options` string (#134).
//!
//! DMRGateway doesn't parse `Options`: it sends the string as it is to the
//! network at login (the `RPTO` packet), so its format is the network's.
//! The networks use `;`-separated `KEY=VALUE` items, for example
//! `TS1=91;TS2=235;PASS=…`, and some of those items carry a passphrase:
//!
//! - `PASS=` (and `Pass=`): the hotspot passphrase of FreeDMR-style masters
//!   such as ADN Systems, and `PASS=` in QuadNet-style self-service setups;
//! - `KEY=`: the per-user session key of FreeDMR-style masters, which
//!   later `OPTIONS` must repeat.
//!
//! [`mask`] hides the value of each such item and keeps everything else byte
//! for byte, so the talkgroups stay readable in the config preview (#133)
//! and in the excerpts of config mistakes (#120). The rendered INI keeps the
//! real value: only what is shown is masked.

use std::borrow::Cow;

use crate::diagnostic::{HIDDEN, is_secret_key};

/// What separates items in an `options` string.
pub const SEPARATOR: char = ';';

/// Whether an item called `key` carries a secret: `PASS` in any case, or
/// any key [`crate::diagnostic`] treats as secret (`KEY`, `PASSWORD`,
/// `PASSPHRASE`, `TOKEN`, …). Whitespace around the key is ignored: the
/// networks don't allow it, but hiding a little more is harmless.
#[must_use]
pub fn is_secret_option(key: &str) -> bool {
    let key = key.trim();
    key.eq_ignore_ascii_case("pass") || is_secret_key(key)
}

/// `options` with the value of each secret item (see [`is_secret_option`])
/// replaced by `[hidden]`: `TS1=1;PASS=abc;TS2=91` becomes
/// `TS1=1;PASS=[hidden];TS2=91`. Separators, empty items, a trailing `;`
/// and every other item are kept as they are; an item without `=` or with an
/// empty value has nothing to hide. Borrows when nothing is hidden. Linear in
/// the length of `options`.
#[must_use]
pub fn mask(options: &str) -> Cow<'_, str> {
    let mut out: Option<String> = None;
    // `options[..copied]` is already in `out`.
    let mut copied = 0;
    let mut pos = 0;
    for item in options.split(SEPARATOR) {
        if let Some((key, value)) = item.split_once('=')
            && !value.is_empty()
            && is_secret_option(key)
        {
            let out = out.get_or_insert_with(|| String::with_capacity(options.len()));
            let value_start = pos + key.len() + 1;
            out.push_str(&options[copied..value_start]);
            out.push_str(HIDDEN);
            copied = value_start + value.len();
        }
        pos += item.len() + SEPARATOR.len_utf8();
    }
    match out {
        Some(mut out) => {
            out.push_str(&options[copied..]);
            Cow::Owned(out)
        }
        None => Cow::Borrowed(options),
    }
}

/// One line of TOML source with [`mask`] applied to the body of every string
/// on it and to the text between them, for the excerpts of config mistakes:
/// `options = "TS1=1;PASS=abc"` becomes `options = "TS1=1;PASS=[hidden]"`.
/// The text outside strings is masked too, so a line that carries on a
/// multi-line `options` string is covered. Linear in the length of `line`.
pub(crate) fn mask_toml_line(line: &str) -> Cow<'_, str> {
    if !line.contains('=') {
        return Cow::Borrowed(line);
    }
    let bytes = line.as_bytes();
    let mut out = String::with_capacity(line.len());
    let mut changed = false;
    let mut part = |out: &mut String, text: &str| {
        let masked = mask(text);
        changed |= matches!(masked, Cow::Owned(_));
        out.push_str(&masked);
    };
    let mut quote: Option<u8> = None;
    let mut start = 0;
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        match quote {
            // An escape in a basic string: the next byte is not a quote.
            Some(b'"') if b == b'\\' => {
                i += 2;
                continue;
            }
            Some(q) if b == q => quote = None,
            None if b == b'"' || b == b'\'' => quote = Some(b),
            _ => {
                i += 1;
                continue;
            }
        }
        // `i` is an ASCII quote, so both slices end on a char boundary.
        part(&mut out, &line[start..i]);
        out.push(char::from(b));
        start = i + 1;
        i += 1;
    }
    part(&mut out, &line[start.min(line.len())..]);
    if changed {
        Cow::Owned(out)
    } else {
        Cow::Borrowed(line)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_only_the_passphrase_value() {
        for (options, want) in [
            ("TS1=1;PASS=abc;TS2=91", "TS1=1;PASS=[hidden];TS2=91"),
            // Any letter case, any position.
            ("PASS=abc;TS2=91", "PASS=[hidden];TS2=91"),
            ("TS2=91;pass=abc", "TS2=91;pass=[hidden]"),
            ("TS2=91;Pass=abc;TIMER=10", "TS2=91;Pass=[hidden];TIMER=10"),
            // A trailing separator, empty items and doubled separators stay.
            ("TS2=91;PASS=abc;", "TS2=91;PASS=[hidden];"),
            (";;PASS=abc;;", ";;PASS=[hidden];;"),
            // Everything up to the next `;` is the value, `=` included.
            ("PASS=a=b;TS1=1", "PASS=[hidden];TS1=1"),
            // Several secret items, FreeDMR's KEY and longer spellings.
            (
                "KEY=k1;TS1=91,92;PASS=p;PASSWORD=x;Passphrase=y",
                "KEY=[hidden];TS1=91,92;PASS=[hidden];PASSWORD=[hidden];Passphrase=[hidden]",
            ),
            // Spaces around the key: not valid for the networks, hidden anyway.
            (" PASS =abc; TS1=1", " PASS =[hidden]; TS1=1"),
            // Non-ASCII in and around the value.
            ("PASS=pässwörd;TS1=1", "PASS=[hidden];TS1=1"),
            ("TG=ü;PASS=x", "TG=ü;PASS=[hidden]"),
        ] {
            assert_eq!(mask(options), want, "{options}");
        }
    }

    #[test]
    fn keeps_strings_without_a_secret_byte_for_byte() {
        for options in [
            "",
            ";",
            "TS1=1;TS2=91",
            // An empty value or no `=` has nothing to hide.
            "TS1=1;PASS=;TS2=91",
            "PASS",
            "PASS;TS1=1",
            // Talkgroup and timer keys are not secret.
            "StartRef=4000;RelinkTime=60;UserLink=1;TS1_1=91;DIAL=0;VOICE=0;LANG=0;SINGLE=0;TIMER=10",
            "DEFAULT_DIAL_TS2=2350;TGTO1=5;NDD_SLOT=2;IDENTTG=9;VOICETG=9",
            // `PASS` only as part of a value or a longer non-secret key.
            "NAME=PASS;PASSALL=1;BYPASS=1",
        ] {
            assert!(matches!(mask(options), Cow::Borrowed(_)), "{options}");
            assert_eq!(mask(options), options);
        }
    }

    #[test]
    fn secret_option_keys() {
        for key in [
            "PASS",
            "pass",
            "Pass",
            " PASS ",
            "KEY",
            "key",
            "PASSWORD",
            "Passphrase",
            "TOKEN",
        ] {
            assert!(is_secret_option(key), "{key}");
        }
        for key in [
            "TS1", "TS2", "PASSALL", "BYPASS", "TIMER", "DIAL", "StartRef", "UserLink", "",
        ] {
            assert!(!is_secret_option(key), "{key}");
        }
    }

    #[test]
    fn masks_strings_on_a_toml_line() {
        for (line, want) in [
            (
                r#"options = "TS1=1;PASS=abc;TS2=91""#,
                r#"options = "TS1=1;PASS=[hidden];TS2=91""#,
            ),
            (r#"options = "PASS=abc""#, r#"options = "PASS=[hidden]""#),
            (
                r"options = 'PASS=abc;TS2=91'",
                r"options = 'PASS=[hidden];TS2=91'",
            ),
            // A quote inside the other kind of string, and an escaped quote,
            // don't end the string early.
            (
                r#"options = "PASS=ab'c\"d;TS1=1""#,
                r#"options = "PASS=[hidden];TS1=1""#,
            ),
            // Inline tables: every string on the line.
            (
                r#"{ name = "FreeDMR", options = "KEY=k;TS2=91" }"#,
                r#"{ name = "FreeDMR", options = "KEY=[hidden];TS2=91" }"#,
            ),
            // The later line of a multi-line string, and an unterminated one.
            (r#"TS2=91;PASS=abc""""#, r#"TS2=91;PASS=[hidden]""""#),
            (r#"options = "PASS=abc"#, r#"options = "PASS=[hidden]"#),
        ] {
            assert_eq!(mask_toml_line(line), want, "{line}");
        }
        for line in [
            "",
            "[[dmr.networks]]",
            r#"options = "TS1=1;TS2=91""#,
            r#"name = "PASS""#,
            r"x = '\'",
        ] {
            assert!(matches!(mask_toml_line(line), Cow::Borrowed(_)), "{line}");
        }
    }

    /// A string much longer than any config body (128 KiB) is masked in
    /// linear time: well under a second even in a debug build.
    #[test]
    fn long_strings_are_fast() {
        let items = 200_000;
        let options = "TS1=91;PASS=abc;".repeat(items);
        let started = std::time::Instant::now();
        let masked = mask(&options);
        let line = mask_toml_line(&format!("options = \"{options}\"")).into_owned();
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
        assert_eq!(masked.matches(HIDDEN).count(), items);
        assert_eq!(line.matches(HIDDEN).count(), items);
        assert!(!masked.contains("abc") && !line.contains("abc"));
    }
}
