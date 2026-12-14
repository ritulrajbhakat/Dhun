use std::collections::HashMap;
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone)]
pub struct RateLimiter {
    state: Arc<Mutex<HashMap<String, Vec<i64>>>>, // Guest IP/ID -> timestamps of recent requests
    max_requests_per_window: usize,
    window_secs: i64,
}

impl RateLimiter {
    pub fn new(max_requests_per_window: usize, window_secs: i64) -> Self {
        Self {
            state: Arc::new(Mutex::new(HashMap::new())),
            max_requests_per_window,
            window_secs,
        }
    }

    pub fn check_and_record(&self, guest_id: &str) -> bool {
        let now = chrono::Utc::now().timestamp();
        let cutoff = now - self.window_secs;

        let mut map = self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        // Evict idle keys so the map cannot grow without bound.
        if map.len() > 1024 {
            map.retain(|_, ts| ts.iter().any(|&t| t > cutoff));
        }
        let timestamps = map.entry(guest_id.to_string()).or_default();

        // Prune older requests
        timestamps.retain(|&t| t > cutoff);

        if timestamps.len() >= self.max_requests_per_window {
            false // Rate limit exceeded
        } else {
            timestamps.push(now);
            true
        }
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_after_limit_and_isolates_keys() {
        let rl = RateLimiter::new(3, 60);
        assert!(rl.check_and_record("a"));
        assert!(rl.check_and_record("a"));
        assert!(rl.check_and_record("a"));
        assert!(!rl.check_and_record("a"));
        assert!(rl.check_and_record("b"));
    }

    #[test]
    fn idle_keys_are_evicted() {
        let rl = RateLimiter::new(1, 0); // zero-second window: everything is immediately stale
        for i in 0..2000 {
            rl.check_and_record(&format!("k{i}"));
        }
        assert!(rl.state.lock().unwrap().len() <= 1100);
    }
}
