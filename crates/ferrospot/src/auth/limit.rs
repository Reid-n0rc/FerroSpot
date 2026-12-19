//! Failed-attempt rate limiting: at most `max` failures per key in a sliding
//! window. Memory stays bounded: at most [`MAX_KEYS`] keys, oldest dropped.

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use super::lock;

/// Most keys (addresses or accounts) tracked at once.
pub const MAX_KEYS: usize = 1024;

#[derive(Debug)]
pub struct Limiter {
    max: usize,
    window: Duration,
    failures: Mutex<HashMap<String, VecDeque<Instant>>>,
}

impl Limiter {
    pub fn new(max: usize, window: Duration) -> Self {
        Self {
            max,
            window,
            failures: Mutex::new(HashMap::new()),
        }
    }

    /// `Err(retry_after)` while `key` has used up its failures.
    pub fn check(&self, key: &str) -> Result<(), Duration> {
        self.check_at(key, Instant::now())
    }

    pub fn check_at(&self, key: &str, now: Instant) -> Result<(), Duration> {
        let mut map = lock(&self.failures);
        let Some(times) = map.get_mut(key) else {
            return Ok(());
        };
        self.expire(times, now);
        if times.len() < self.max {
            return Ok(());
        }
        let oldest = times.front().copied().unwrap_or(now);
        Err(self
            .window
            .saturating_sub(now.saturating_duration_since(oldest))
            .max(Duration::from_secs(1)))
    }

    /// Record a failure for `key`.
    pub fn fail(&self, key: &str) {
        self.fail_at(key, Instant::now());
    }

    pub fn fail_at(&self, key: &str, now: Instant) {
        let mut map = lock(&self.failures);
        if !map.contains_key(key) && map.len() >= MAX_KEYS {
            // Drop expired keys first, then the one whose last failure is oldest.
            map.retain(|_, t| {
                t.back()
                    .is_some_and(|&last| now.saturating_duration_since(last) < self.window)
            });
            if map.len() >= MAX_KEYS
                && let Some(k) = map
                    .iter()
                    .min_by_key(|(_, t)| t.back().copied())
                    .map(|(k, _)| k.clone())
            {
                map.remove(&k);
            }
        }
        let times = map.entry(key.to_owned()).or_default();
        self.expire(times, now);
        times.push_back(now);
        while times.len() > self.max {
            times.pop_front();
        }
    }

    /// Forget `key`'s failures (after a successful login).
    pub fn clear(&self, key: &str) {
        lock(&self.failures).remove(key);
    }

    fn expire(&self, times: &mut VecDeque<Instant>, now: Instant) {
        while times
            .front()
            .is_some_and(|&t| now.saturating_duration_since(t) >= self.window)
        {
            times.pop_front();
        }
    }

    #[cfg(test)]
    pub fn keys(&self) -> usize {
        lock(&self.failures).len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_after_max_failures_until_the_window_passes() {
        let l = Limiter::new(3, Duration::from_secs(60));
        let t0 = Instant::now();
        for i in 0..3 {
            assert!(l.check_at("a", t0).is_ok(), "{i}");
            l.fail_at("a", t0 + Duration::from_secs(i));
        }
        let wait = l.check_at("a", t0 + Duration::from_secs(10)).unwrap_err();
        assert_eq!(wait, Duration::from_secs(50));
        assert!(l.check_at("b", t0).is_ok(), "other keys are unaffected");
        assert!(l.check_at("a", t0 + Duration::from_secs(60)).is_ok());
        // Failing again past the cap keeps only the newest `max`.
        for _ in 0..5 {
            l.fail_at("a", t0 + Duration::from_secs(61));
        }
        assert_eq!(
            l.check_at("a", t0 + Duration::from_secs(120)).unwrap_err(),
            Duration::from_secs(1),
            "never says retry after 0 s"
        );
        l.clear("a");
        assert!(l.check_at("a", t0 + Duration::from_secs(61)).is_ok());
    }

    #[test]
    fn key_count_stays_bounded() {
        let l = Limiter::new(1, Duration::from_secs(60));
        let t0 = Instant::now();
        for i in 0..MAX_KEYS {
            l.fail_at(&format!("k{i}"), t0 + Duration::from_millis(i as u64));
        }
        assert_eq!(l.keys(), MAX_KEYS);
        // Full of live keys: the oldest goes.
        l.fail_at("new", t0 + Duration::from_secs(1));
        assert_eq!(l.keys(), MAX_KEYS);
        assert!(l.check_at("k0", t0 + Duration::from_secs(1)).is_ok());
        assert!(l.check_at("new", t0 + Duration::from_secs(1)).is_err());
        // Once they've expired, they all go at once.
        l.fail_at("later", t0 + Duration::from_secs(120));
        assert_eq!(l.keys(), 1);
    }
}
