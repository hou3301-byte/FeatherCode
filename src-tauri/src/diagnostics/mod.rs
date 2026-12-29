use crate::security::redact_sensitive;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::Mutex;

const MAX_LOG_ENTRIES: usize = 600;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticEntry {
    pub timestamp: String,
    pub level: String,
    pub category: String,
    pub env_id: Option<String>,
    pub message: String,
}

pub struct DiagnosticsStore {
    entries: Mutex<VecDeque<DiagnosticEntry>>,
}

impl DiagnosticsStore {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(VecDeque::with_capacity(MAX_LOG_ENTRIES)),
        }
    }

    pub fn record(&self, level: &str, category: &str, env_id: Option<&str>, message: impl AsRef<str>) {
        let sanitized = redact_sensitive(message.as_ref());
        let entry = DiagnosticEntry {
            timestamp: Utc::now().to_rfc3339(),
            level: level.to_string(),
            category: category.to_string(),
            env_id: env_id.map(|s| s.to_string()),
            message: sanitized,
        };
        if let Ok(mut guard) = self.entries.lock() {
            if guard.len() >= MAX_LOG_ENTRIES {
                guard.pop_front();
            }
            guard.push_back(entry);
        }
    }

    pub fn info(&self, category: &str, env_id: Option<&str>, message: impl AsRef<str>) {
        self.record("info", category, env_id, message);
    }

    pub fn warn(&self, category: &str, env_id: Option<&str>, message: impl AsRef<str>) {
        self.record("warn", category, env_id, message);
    }

    pub fn error(&self, category: &str, env_id: Option<&str>, message: impl AsRef<str>) {
        self.record("error", category, env_id, message);
    }

    pub fn list(&self, limit: usize) -> Vec<DiagnosticEntry> {
        if let Ok(guard) = self.entries.lock() {
            let take = limit.min(guard.len());
            guard.iter().rev().take(take).cloned().collect::<Vec<_>>().into_iter().rev().collect()
        } else {
            Vec::new()
        }
    }

    pub fn clear(&self) {
        if let Ok(mut guard) = self.entries.lock() {
            guard.clear();
        }
    }
}

impl Default for DiagnosticsStore {
    fn default() -> Self {
        Self::new()
    }
}
