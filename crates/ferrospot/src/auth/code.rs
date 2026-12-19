//! One-time codes printed to the container log: the first-run setup code
//! (decision 33) and, later, the break-glass recovery code (decision 35).
//! Whoever can read the container log owns the box anyway, so a code from
//! the log proves ownership without a default password.

use std::time::Instant;

use super::{AuthError, CODE_MAX_FAILURES, CODE_TTL, constant_time_eq, random_bytes};

/// Crockford base 32: no I, L, O or U, so a code read off a screen can't be
/// mistyped as a lookalike.
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/// Characters in a code (40 bits), shown as two groups of four.
const LEN: usize = 8;

/// What a code unlocks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodePurpose {
    /// Create the first admin account.
    Setup,
    /// Sign in one local admin when the normal sign-in is unavailable (#204).
    #[allow(dead_code)] // used by the OIDC break-glass path (#204)
    Recovery,
}

impl CodePurpose {
    fn label(self) -> &'static str {
        match self {
            Self::Setup => "Setup code",
            Self::Recovery => "Recovery code",
        }
    }

    fn purpose(self) -> &'static str {
        match self {
            Self::Setup => "enter it in the web UI to create the admin account",
            Self::Recovery => "enter it on the sign-in page to sign in as a local admin",
        }
    }
}

/// A short-lived code with a limited number of tries.
#[derive(Debug)]
pub struct OneTimeCode {
    purpose: CodePurpose,
    /// Normalised: [`ALPHABET`] characters only, no dash.
    code: [u8; LEN],
    issued: Instant,
    failures: u32,
}

impl OneTimeCode {
    /// A new random code.
    pub fn issue(purpose: CodePurpose, now: Instant) -> Result<Self, AuthError> {
        let random: [u8; LEN] = random_bytes()?;
        // 256 is a multiple of 32, so `% 32` is unbiased.
        let code = random.map(|b| ALPHABET[usize::from(b) % ALPHABET.len()]);
        Ok(Self {
            purpose,
            code,
            issued: now,
            failures: 0,
        })
    }

    /// `7Q4K-M2XD`.
    pub fn display(&self) -> String {
        let s = String::from_utf8_lossy(&self.code);
        format!("{}-{}", &s[..4], &s[4..])
    }

    /// Print the code to the log (the only place it appears).
    pub fn log(&self) {
        let minutes = CODE_TTL.as_secs() / 60;
        let line = format!(
            "{}: {} (valid {minutes} minutes; {})",
            self.purpose.label(),
            self.display(),
            self.purpose.purpose()
        );
        tracing::warn!("{line}");
    }

    /// Not expired and not burned by too many wrong tries.
    pub fn usable_at(&self, now: Instant) -> bool {
        now.saturating_duration_since(self.issued) < CODE_TTL && self.failures < CODE_MAX_FAILURES
    }

    /// Whether `input` is this code (case, dashes and spaces don't matter;
    /// `O`, `I` and `L` read as `0`, `1` and `1`). A wrong input counts as a
    /// failure.
    pub fn check_at(&mut self, input: &str, now: Instant) -> bool {
        if !self.usable_at(now) {
            return false;
        }
        let ok = constant_time_eq(&normalise(input), &self.code);
        if !ok {
            self.failures += 1;
        }
        ok
    }
}

fn normalise(input: &str) -> Vec<u8> {
    input
        .bytes()
        .filter(|b| !matches!(b, b'-' | b' ' | b'\t'))
        .take(64)
        .map(|b| match b.to_ascii_uppercase() {
            b'O' => b'0',
            b'I' | b'L' => b'1',
            c => c,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn code(s: [u8; LEN]) -> OneTimeCode {
        OneTimeCode {
            purpose: CodePurpose::Setup,
            code: s,
            issued: Instant::now(),
            failures: 0,
        }
    }

    #[test]
    fn issued_codes_use_the_alphabet_and_differ() {
        let now = Instant::now();
        let a = OneTimeCode::issue(CodePurpose::Setup, now).unwrap();
        let b = OneTimeCode::issue(CodePurpose::Recovery, now).unwrap();
        assert!(a.code.iter().all(|c| ALPHABET.contains(c)));
        assert_ne!(a.code, b.code, "40 random bits collide almost never");
        let shown = a.display();
        assert_eq!(shown.len(), 9);
        assert_eq!(&shown[4..5], "-");
        a.log();
        b.log();
    }

    #[test]
    fn input_is_read_forgivingly() {
        let now = Instant::now();
        let mut c = code(*b"7Q4KM2X0");
        assert!(c.check_at("7q4k-m2xo", now));
        assert!(c.check_at(" 7Q4K M2X0 ", now));
        let mut c = code(*b"11AB2345");
        assert!(c.check_at("il-ab-23-45", now));
        assert_eq!(c.failures, 0);
    }

    #[test]
    fn wrong_tries_burn_the_code() {
        let now = Instant::now();
        let mut c = code(*b"7Q4KM2X0");
        for _ in 0..CODE_MAX_FAILURES {
            assert!(!c.check_at("AAAA-AAAA", now));
        }
        assert!(!c.usable_at(now));
        assert!(
            !c.check_at("7Q4K-M2X0", now),
            "burned: even the right code fails"
        );
        assert!(!c.check_at("", now));
    }

    #[test]
    fn codes_expire() {
        let mut c = code(*b"7Q4KM2X0");
        let later = c.issued + CODE_TTL + Duration::from_secs(1);
        assert!(!c.usable_at(later));
        assert!(!c.check_at("7Q4K-M2X0", later));
        assert_eq!(c.failures, 0, "an expired code isn't a wrong try");
    }
}
