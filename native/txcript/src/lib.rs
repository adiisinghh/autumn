//! txcript — native content search for Autumn's session library.
//!
//! This is a focused spike: it replaces the hot `readFileSync + toLowerCase +
//! split("\\n")` loop in `electron/backend/portable-sessions.ts`. The TS
//! contract and every cap are preserved; the addon is optional and the TS path
//! remains the fallback when it is not installed.

#![deny(clippy::all)]

mod discover;

use napi_derive::napi;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

const HIT_LIMIT: usize = 12; // searchTranscriptLines collects 4× HITS_PER_SESSION; TS slices to 3.

#[derive(Debug, Deserialize)]
struct FileSpec {
    key: String,
    path: String,
}

#[derive(Debug, Deserialize)]
struct SearchInput {
    pattern: String,
    files: Vec<FileSpec>,
}

#[derive(Debug, Serialize)]
struct SearchResult {
    key: String,
    hits: Vec<String>,
}

/// Case-insensitive ASCII substring search without lowercasing the haystack.
/// This mirrors `line.toLowerCase().includes(needle)` for ASCII patterns;
/// non-ASCII queries stay on the TS fallback (see txcript.ts).
fn contains_ascii_ci(haystack: &[u8], needle: &[u8]) -> bool {
    if needle.is_empty() || needle.len() > haystack.len() {
        return false;
    }
    let lower = needle[0].to_ascii_lowercase();
    let upper = needle[0].to_ascii_uppercase();
    let mut offset = 0usize;
    while offset + needle.len() <= haystack.len() {
        let Some(found) = memchr::memchr2(lower, upper, &haystack[offset..]) else {
            break;
        };
        let start = offset + found;
        if start + needle.len() > haystack.len() {
            break;
        }
        let slice = &haystack[start..start + needle.len()];
        if slice
            .iter()
            .zip(needle.iter())
            .all(|(a, b)| a.eq_ignore_ascii_case(b))
        {
            return true;
        }
        offset = start + 1;
    }
    false
}

/// Match `line.toLowerCase().includes(needle)` from `portable-sessions.ts`.
///
/// The ASCII fast path avoids allocating for ordinary lines; non-ASCII lines
/// must use full Unicode lowercasing because JS folds characters such as
/// U+0130 (`İ` → `i̇`, which then contains ASCII `"i"`) and U+212A (`K` → `k`).
/// ASCII-only case folding silently misses those lines.
fn hits_in(text: &str, needle: &str) -> Vec<String> {
    let mut hits = Vec::new();
    let bytes = needle.as_bytes();
    for raw in text.split('\n') {
        if raw.trim().is_empty() {
            continue;
        }
        let matched = if raw.is_ascii() {
            contains_ascii_ci(raw.as_bytes(), bytes)
        } else {
            raw.to_lowercase().contains(needle)
        };
        if matched {
            hits.push(raw.to_string());
            if hits.len() >= HIT_LIMIT {
                break;
            }
        }
    }
    hits
}

/// Exact TS parity helper: `searchTranscriptLines(text, pattern)`.
#[napi(js_name = "searchTranscriptLines")]
pub fn search_transcript_lines(text: String, pattern: String) -> Vec<String> {
    let needle = pattern.trim().to_lowercase();
    if needle.is_empty() {
        return Vec::new();
    }
    hits_in(&text, &needle)
}

/// Search many transcript files in parallel. Input/output are JSON strings so
/// the bridge stays one napi call with no shared object lifetime.
#[napi(js_name = "searchTranscriptFiles")]
pub fn search_transcript_files(input_json: String) -> String {
    let input: SearchInput = serde_json::from_str(&input_json).unwrap_or(SearchInput {
        pattern: String::new(),
        files: Vec::new(),
    });
    let needle = input.pattern.trim().to_lowercase();
    if needle.is_empty() {
        return "[]".to_string();
    }

    let results: Vec<SearchResult> = input
        .files
        .par_iter()
        .map(|spec| {
            let hits = match std::fs::read(&spec.path) {
                Ok(bytes) => {
                    let text = String::from_utf8_lossy(&bytes);
                    hits_in(&text, &needle)
                }
                Err(_) => Vec::new(),
            };
            SearchResult {
                key: spec.key.clone(),
                hits,
            }
        })
        .collect();

    serde_json::to_string(&results).unwrap_or_else(|_| "[]".to_string())
}

/// Discover portable sessions with parallel stat + parsing.
#[napi(js_name = "discover")]
pub fn discover(roots_json: String, known_ids_json: String) -> String {
    discover::discover_json(&roots_json, &known_ids_json)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ascii_case_insensitive_match() {
        assert!(contains_ascii_ci(b"Fix The Finder", b"the finder"));
        assert!(!contains_ascii_ci(b"Fix The Finder", b"the founder"));
        assert!(!contains_ascii_ci(b"short", b"short needle"));
    }

    #[test]
    fn parity_with_search_transcript_lines() {
        let text = "alpha\n\nNeedle here\nother\nNEEDLE again\n";
        let hits = search_transcript_lines(text.to_string(), "needle".to_string());
        assert_eq!(hits, vec!["Needle here", "NEEDLE again"]);
    }

    #[test]
    fn unicode_lowercase_parity_with_js() {
        // Expected values from `String.prototype.toLowerCase()` in Node 24.
        // U+0130 folds to `i\u{307}` (contains ASCII "i"), U+212A folds to "k",
        // and Greek final sigma is context-sensitive.
        assert_eq!("İ".to_lowercase(), "i\u{307}");
        assert_eq!("İSTANBUL".to_lowercase(), "i\u{307}stanbul");
        assert_eq!("K".to_lowercase(), "k");
        assert_eq!("ΟΔΥΣΣΕΥΣ".to_lowercase(), "οδυσσευς");
        assert_eq!("ⅰ".to_lowercase(), "ⅰ");

        let text = "İ needle\nKelvin\nΟΔΥΣΣΕΥΣ\nⅰ needle\nplain needle\n";
        assert_eq!(
            search_transcript_lines(text.to_string(), "i".to_string()),
            vec!["İ needle", "Kelvin", "plain needle"]
        );
        assert_eq!(
            search_transcript_lines(text.to_string(), "k".to_string()),
            vec!["Kelvin"]
        );
        assert_eq!(
            search_transcript_lines(text.to_string(), "υσ".to_string()),
            vec!["ΟΔΥΣΣΕΥΣ"]
        );
    }
}
