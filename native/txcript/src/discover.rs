//! Rust port of `discoverPortableSessions` and its parsers.
//!
//! The contract is the TypeScript implementation in
//! `electron/backend/portable-sessions.ts`: same layouts, same caps, same
//! ordering, same title/cwd rules. `portable-sessions.test.js` compares both.

use rayon::prelude::*;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashSet,
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

const FILES_PER_HARNESS_CAP: usize = 300;
const RESULT_CAP: usize = 120;
const RESULT_BREAK: usize = RESULT_CAP * 2;
const MIN_BYTES: u64 = 512;
const CHUNK_BYTES: u64 = 64 * 1024;
const TITLE_CAP: usize = 120;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Roots {
    pub claude_root: String,
    pub codex_root: String,
    pub pi_root: String,
    pub amp_root: String,
    pub grok_root: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct NativeSession {
    harness: String,
    session_id: String,
    cwd: Option<String>,
    cwd_exists: bool,
    /// Node's `statSync().mtimeMs` is a fractional number of milliseconds.
    last_active: f64,
    size_bytes: u64,
    title: String,
    tracked: bool,
    #[serde(skip_serializing_if = "String::is_empty")]
    file: String,
}

#[derive(Debug, Clone)]
struct Candidate {
    harness: &'static str,
    session_id: String,
    file: String,
}

#[derive(Debug, Clone)]
struct Statted {
    candidate: Candidate,
    last_active: f64,
    size_bytes: u64,
}

fn dir_names(path: &Path) -> Vec<String> {
    fs::read_dir(path)
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .map(|e| e.file_name().to_string_lossy().to_string())
                .collect()
        })
        .unwrap_or_default()
}

fn as_string(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

/// `/^[A-Za-z0-9._-]+$/`
fn uuidish(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// `/^[A-Za-z0-9._-]{1,256}$/` (only ASCII chars, so bytes == UTF-16 units).
fn safe_portable_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 256
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn primary_path(harness: &str, file: &str) -> PathBuf {
    if harness != "grok" {
        return PathBuf::from(file);
    }
    let dir = PathBuf::from(file);
    let log = dir.join("chat_history.jsonl");
    if log.exists() {
        log
    } else {
        dir.join("summary.json")
    }
}

fn claude_files(root: &str) -> Vec<Candidate> {
    let projects = Path::new(root).join("projects");
    let mut out = Vec::new();
    for dir in dir_names(&projects) {
        let project = projects.join(&dir);
        if !project.is_dir() {
            continue;
        }
        for name in dir_names(&project) {
            let Some(id) = name.strip_suffix(".jsonl") else { continue };
            if !uuidish(id) {
                continue;
            }
            out.push(Candidate {
                harness: "claude_code",
                session_id: id.to_string(),
                file: as_string(&project.join(&name)),
            });
        }
    }
    out
}

fn codex_files(root: &str) -> Vec<Candidate> {
    let sessions = Path::new(root).join("sessions");
    let re = Regex::new(
        r"([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\.jsonl$",
    )
    .unwrap();
    let mut out = Vec::new();
    for y in dir_names(&sessions) {
        let year = sessions.join(&y);
        for m in dir_names(&year) {
            let month = year.join(&m);
            for d in dir_names(&month) {
                let day = month.join(&d);
                for name in dir_names(&day) {
                    let Some(cap) = re.captures(&name) else { continue };
                    out.push(Candidate {
                        harness: "codex",
                        session_id: cap[1].to_string(),
                        file: as_string(&day.join(&name)),
                    });
                }
            }
        }
    }
    out
}

fn pi_files(root: &str) -> Vec<Candidate> {
    let base = Path::new(root);
    let mut out = Vec::new();
    for dir in dir_names(base) {
        let folder = base.join(&dir);
        if !folder.is_dir() {
            continue;
        }
        for name in dir_names(&folder) {
            let Some(stem) = name.strip_suffix(".jsonl") else { continue };
            let id = stem.rsplit('_').next().unwrap_or(stem);
            if !safe_portable_id(id) {
                continue;
            }
            out.push(Candidate {
                harness: "pi",
                session_id: id.to_string(),
                file: as_string(&folder.join(&name)),
            });
        }
    }
    out
}

fn amp_files(root: &str) -> Vec<Candidate> {
    let base = Path::new(root);
    let mut out = Vec::new();
    for name in dir_names(base) {
        if !name.starts_with("T-") {
            continue;
        }
        let Some(id) = name.strip_suffix(".json") else { continue };
        if !safe_portable_id(id) {
            continue;
        }
        out.push(Candidate {
            harness: "amp",
            session_id: id.to_string(),
            file: as_string(&base.join(&name)),
        });
    }
    out
}

fn grok_files(root: &str) -> Vec<Candidate> {
    let base = Path::new(root);
    let mut out = Vec::new();
    for cwd_dir in dir_names(base) {
        let bucket = base.join(&cwd_dir);
        if !bucket.is_dir() {
            continue;
        }
        for sess in dir_names(&bucket) {
            if !safe_portable_id(&sess) {
                continue;
            }
            let dir = bucket.join(&sess);
            if !dir.join("summary.json").exists() && !dir.join("chat_history.jsonl").exists() {
                continue;
            }
            out.push(Candidate {
                harness: "grok",
                session_id: sess,
                file: as_string(&dir),
            });
        }
    }
    out
}

fn candidates(roots: &Roots, harness: &str) -> Vec<Candidate> {
    match harness {
        "claude_code" => claude_files(&roots.claude_root),
        "codex" => codex_files(&roots.codex_root),
        "pi" => pi_files(&roots.pi_root),
        "amp" => amp_files(&roots.amp_root),
        "grok" => grok_files(&roots.grok_root),
        _ => Vec::new(),
    }
}

/// Match Node's `statSync().mtimeMs`: a fractional number of milliseconds
/// since the Unix epoch (not a truncated integer).
///
/// The arithmetic MUST be `secs * 1000 + nanos / 1e6`, which is what Node
/// does. Folding the two into one nanosecond count first (`nanos as f64 / 1e6`)
/// is NOT equivalent: a current timestamp is ~1.8e18 ns, far beyond f64's
/// 53-bit exact-integer range (9.007e15), so the conversion rounds to a
/// multiple of 256 ns *before* the division — a second rounding error that
/// lands ~0.00024 ms away from Node's value in ~30% of real timestamps and
/// breaks the `deepStrictEqual` parity tests.
fn mtime_ms(meta: &fs::Metadata) -> f64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as f64 * 1_000.0 + d.subsec_nanos() as f64 / 1_000_000.0)
        .unwrap_or(0.0)
}

fn harvest(roots: &Roots, harness: &str) -> Vec<Statted> {
    let mut rows: Vec<Statted> = candidates(roots, harness)
        .into_par_iter()
        .filter_map(|candidate| {
            let meta = fs::metadata(primary_path(candidate.harness, &candidate.file)).ok()?;
            let size_bytes = meta.len();
            if size_bytes < MIN_BYTES {
                return None;
            }
            Some(Statted {
                candidate,
                last_active: mtime_ms(&meta),
                size_bytes,
            })
        })
        .collect();
    rows.sort_by(|a, b| b.last_active.total_cmp(&a.last_active));
    rows.truncate(FILES_PER_HARNESS_CAP);
    rows
}

fn first_chunk(path: &Path) -> Option<String> {
    let file = fs::File::open(path).ok()?;
    let mut buf = Vec::new();
    file.take(CHUNK_BYTES).read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).to_string())
}

fn json_lines(chunk: &str) -> Vec<Value> {
    chunk
        .split('\n')
        .filter_map(|line| {
            let t = line.trim();
            if !t.starts_with('{') {
                return None;
            }
            serde_json::from_str(t).ok()
        })
        .collect()
}

/// Detect `\uD800`-style lone surrogate escapes, which JS `JSON.parse`
/// accepts but `serde_json` rejects. Rust `String` is UTF-8 and cannot hold a
/// lone surrogate, so exact parity with the TS reference is impossible here:
/// `discover_json` returns `"null"` and the TS wrapper takes over.
fn has_lone_surrogate_escape(s: &str) -> bool {
    fn hex4(b: &[u8]) -> Option<u16> {
        let digits = b.get(..4)?;
        if !digits.iter().all(u8::is_ascii_hexdigit) {
            return None;
        }
        u16::from_str_radix(std::str::from_utf8(digits).ok()?, 16).ok()
    }

    let b = s.as_bytes();
    let mut i = 0usize;
    while i < b.len() {
        if b[i] != b'\\' {
            i += 1;
            continue;
        }
        // Consecutive backslashes: only an odd count leaves a backslash that
        // actually starts a JSON escape (`\\uD800` is literal text, not one).
        let mut j = i;
        while j < b.len() && b[j] == b'\\' {
            j += 1;
        }
        if (j - i) % 2 == 1 && j + 5 <= b.len() && b[j] == b'u' {
            if let Some(v) = hex4(&b[j + 1..]) {
                if (0xD800..=0xDBFF).contains(&v) {
                    // A high surrogate must be immediately followed by a low
                    // surrogate escape to be well-formed.
                    let paired = j + 11 <= b.len()
                        && b[j + 5] == b'\\'
                        && b[j + 6] == b'u'
                        && hex4(&b[j + 7..]).is_some_and(|lo| (0xDC00..=0xDFFF).contains(&lo));
                    if !paired {
                        return true;
                    }
                    i = j + 11;
                    continue;
                }
                if (0xDC00..=0xDFFF).contains(&v) {
                    return true;
                }
            }
            i = j + 5;
            continue;
        }
        i = j;
    }
    false
}

fn unescape_json_string(s: &str) -> Option<String> {
    serde_json::from_str::<String>(&format!("\"{}\"", s)).ok()
}

fn extract_cwd(chunk: &str) -> Option<String> {
    let re = Regex::new(r#""cwd"\s*:\s*"((?:[^"\\]|\\.)*)""#).unwrap();
    let cap = re.captures(chunk)?;
    unescape_json_string(&cap[1])
}

fn codex_cwd(chunk: &str) -> Option<String> {
    for line in json_lines(chunk) {
        if line.get("type").and_then(|v| v.as_str()) != Some("session_meta") {
            continue;
        }
        // TS returns on the *first* session_meta line, even when its cwd is
        // missing/empty, so do not keep scanning later session_meta lines.
        let cwd = line.get("payload").and_then(|v| v.get("cwd")).and_then(|v| v.as_str());
        return match cwd {
            Some(cwd) if !cwd.is_empty() => Some(cwd.to_string()),
            _ => None,
        };
    }
    None
}

fn pi_cwd(chunk: &str) -> Option<String> {
    for line in json_lines(chunk) {
        if line.get("type").and_then(|v| v.as_str()) != Some("session") {
            continue;
        }
        // TS returns on the first session line, even when cwd is missing.
        let cwd = line.get("cwd").and_then(|v| v.as_str());
        return match cwd {
            Some(cwd) if !cwd.is_empty() => Some(cwd.to_string()),
            _ => None,
        };
    }
    None
}

/// Faithful `decodeURIComponent`: invalid percent escapes or invalid UTF-8
/// make JS throw, and the caller then keeps the raw string.
fn js_decode_uri_component(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len()
                || !bytes[i + 1].is_ascii_hexdigit()
                || !bytes[i + 2].is_ascii_hexdigit()
            {
                return s.to_string();
            }
            i += 3;
        } else {
            i += 1;
        }
    }
    percent_encoding::percent_decode_str(s)
        .decode_utf8()
        .map(|c| c.into_owned())
        .unwrap_or_else(|_| s.to_string())
}

fn file_uri_to_path(uri: &str) -> Option<String> {
    let rest = uri.strip_prefix("file://")?;
    // TS only adds the `//` when `rest` is non-empty AND does not start with `/`.
    let mut rest = if !rest.is_empty() && !rest.starts_with('/') {
        format!("//{}", rest)
    } else {
        rest.to_string()
    };
    rest = js_decode_uri_component(&rest);
    let drive = Regex::new(r"^/[A-Za-z]:").unwrap();
    if drive.is_match(&rest) {
        rest.remove(0);
    }
    if rest.is_empty() {
        None
    } else {
        Some(rest)
    }
}

fn amp_meta(chunk: &str) -> (Option<String>, Option<String>) {
    if let Ok(doc) = serde_json::from_str::<Value>(chunk) {
        let uri = doc
            .get("env")
            .and_then(|v| v.get("initial"))
            .and_then(|v| v.get("trees"))
            .and_then(|v| v.get(0))
            .and_then(|v| v.get("uri"))
            .and_then(|v| v.as_str());
        let title = doc
            .get("title")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(cap120);
        return (uri.and_then(file_uri_to_path), title);
    }
    // Regex fallback over the raw chunk; the title search is limited to the
    // head before `"messages"` (TS behaviour).
    let head = chunk
        .find("\"messages\"")
        .map(|idx| &chunk[..idx])
        .unwrap_or(chunk);
    let title_re = Regex::new(r#""title"\s*:\s*"((?:[^"\\]|\\.)*)""#).unwrap();
    let uri_re = Regex::new(r#""trees"\s*:\s*\[\s*\{\s*"uri"\s*:\s*"((?:[^"\\]|\\.)*)""#).unwrap();
    let title = title_re
        .captures(head)
        .and_then(|c| unescape_json_string(&c[1]))
        .filter(|s| !s.is_empty())
        .map(|s| cap120(s.trim()));
    let cwd = uri_re
        .captures(chunk)
        .and_then(|c| unescape_json_string(&c[1]))
        .and_then(|s| file_uri_to_path(&s));
    (cwd, title)
}

/// JS `String.prototype.slice(0, 120)` counts UTF-16 code units, not Unicode
/// scalar values. Avoid splitting a surrogate pair (Rust `String` cannot hold
/// a lone surrogate), which is the only case where this differs from JS.
fn cap120(s: &str) -> String {
    let mut units = 0usize;
    let mut end = 0usize;
    for (idx, ch) in s.char_indices() {
        let width = ch.len_utf16();
        if units + width > TITLE_CAP {
            break;
        }
        units += width;
        end = idx + ch.len_utf8();
    }
    s[..end].to_string()
}

/// Claude: a string `content`, or an array whose *first* `type: "text"` block
/// is used (even if its text turns out to be empty).
fn claude_content_text(value: Option<&Value>) -> Option<String> {
    let value = value?;
    if let Some(s) = value.as_str() {
        return if s.trim().is_empty() { None } else { Some(s.to_string()) };
    }
    let array = value.as_array()?;
    let block = array
        .iter()
        .find(|b| b.get("type").and_then(|v| v.as_str()) == Some("text"))?;
    let text = block.get("text").and_then(|v| v.as_str())?;
    if text.trim().is_empty() {
        None
    } else {
        Some(text.to_string())
    }
}

/// Codex: `content.find(b => typeof b.text === "string" && b.text.trim())`.
/// No `type` check and string items are not accepted (a string `content`
/// would throw in JS; we simply produce no text).
fn codex_content_text(value: Option<&Value>) -> Option<String> {
    let array = value?.as_array()?;
    let block = array.iter().find(|b| {
        b.get("text")
            .and_then(|v| v.as_str())
            .is_some_and(|t| !t.trim().is_empty())
    })?;
    block.get("text").and_then(|v| v.as_str()).map(str::to_string)
}

/// Pi/amp: a string `content`, or an array whose first item is either a
/// non-empty string or an object with `type: "text"`; then its text is used.
fn pi_amp_content_text(value: Option<&Value>) -> Option<String> {
    let value = value?;
    if let Some(s) = value.as_str() {
        return if s.trim().is_empty() { None } else { Some(s.to_string()) };
    }
    let array = value.as_array()?;
    let block = array.iter().find(|b| match b.as_str() {
        Some(s) => !s.trim().is_empty(),
        None => b.get("type").and_then(|v| v.as_str()) == Some("text"),
    })?;
    if let Some(s) = block.as_str() {
        return if s.trim().is_empty() { None } else { Some(s.to_string()) };
    }
    block
        .get("text")
        .and_then(|v| v.as_str())
        .and_then(|t| if t.trim().is_empty() { None } else { Some(t.to_string()) })
}

fn first_user_text(lines: &[Value], harness: &str) -> Option<String> {
    for line in lines {
        let ty = line.get("type").and_then(|v| v.as_str());
        match harness {
            "claude_code" => {
                if ty != Some("user") {
                    continue;
                }
                if let Some(text) =
                    claude_content_text(line.get("message").and_then(|v| v.get("content")))
                {
                    return Some(text);
                }
            }
            "codex" => {
                if ty != Some("response_item") {
                    continue;
                }
                let Some(payload) = line.get("payload") else { continue };
                if payload.get("type").and_then(|v| v.as_str()) != Some("message")
                    || payload.get("role").and_then(|v| v.as_str()) != Some("user")
                {
                    continue;
                }
                if let Some(text) = codex_content_text(payload.get("content")) {
                    return Some(text);
                }
            }
            "pi" => {
                if ty != Some("message") {
                    continue;
                }
                let Some(message) = line.get("message") else { continue };
                if message.get("role").and_then(|v| v.as_str()) != Some("user") {
                    continue;
                }
                if let Some(text) = pi_amp_content_text(message.get("content")) {
                    return Some(text);
                }
            }
            "amp" => {
                let message = line.get("message").unwrap_or(line);
                if message.get("role").and_then(|v| v.as_str()) != Some("user") {
                    continue;
                }
                if let Some(text) = pi_amp_content_text(message.get("content")) {
                    return Some(text);
                }
            }
            _ => {}
        }
    }
    None
}

fn title_from_chunk(chunk: &str, harness: &str) -> Option<String> {
    let lines = json_lines(chunk);
    if harness == "claude_code" {
        // TS `lines.find(...)`: the first matching line wins; if its summary
        // is blank, later summary lines are ignored and we fall through.
        let found = lines.iter().find(|l| {
            l.get("type").and_then(|v| v.as_str()) == Some("summary")
                && l.get("summary").and_then(|v| v.as_str()).is_some()
        });
        if let Some(summary) = found
            .and_then(|l| l.get("summary"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
        {
            return Some(cap120(summary.trim()));
        }
    }
    if harness == "pi" {
        let found = lines.iter().find(|l| {
            l.get("type").and_then(|v| v.as_str()) == Some("session_info")
                && l.get("name").and_then(|v| v.as_str()).is_some()
        });
        if let Some(name) = found
            .and_then(|l| l.get("name"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
        {
            return Some(cap120(name.trim()));
        }
    }
    first_user_text(&lines, harness).map(|s| cap120(s.trim()))
}

fn grok_summary_text(text: &str) -> (Option<String>, Option<String>) {
    let Ok(doc) = serde_json::from_str::<Value>(text) else {
        return (None, None);
    };
    let info = doc.get("info");
    let cwd = info
        .and_then(|v| v.get("cwd"))
        .and_then(|v| v.as_str())
        .map(str::to_string);
    // TS uses `typeof title === "string" ? title.trim().slice(0, 120) : null`,
    // so a blank string stays an empty title rather than reaching the fallback.
    let title = info
        .and_then(|v| v.get("title"))
        .and_then(|v| v.as_str())
        .map(|s| cap120(s.trim()));
    (cwd, title)
}

fn grok_summary_file_text(dir: &str) -> Option<String> {
    // TS reads with `readFileSync(..., "utf8")`, which replaces invalid bytes
    // with U+FFFD instead of failing, so use lossy decoding here too.
    let bytes = fs::read(Path::new(dir).join("summary.json")).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(test)]
fn grok_summary(dir: &str) -> (Option<String>, Option<String>) {
    match grok_summary_file_text(dir) {
        Some(text) => grok_summary_text(&text),
        None => (None, None),
    }
}

fn fallback_title(cwd: &Option<String>) -> String {
    let base = cwd
        .as_deref()
        .and_then(|c| c.split(['/', '\\']).filter(|p| !p.is_empty()).last());
    match base {
        Some(base) => format!("Session in {}", base),
        None => "Untitled session".to_string(),
    }
}

enum EntryResult {
    Session(NativeSession),
    Skip,
    /// A lone surrogate escape needs JS's `JSON.parse` semantics; the Rust
    /// string cannot represent it, so the whole discovery falls back to TS.
    Fallback,
}

fn parse_entry(row: &Statted, known: &HashSet<String>) -> EntryResult {
    let path = primary_path(row.candidate.harness, &row.candidate.file);
    let (cwd, title) = match row.candidate.harness {
        "grok" => {
            let Some(text) = grok_summary_file_text(&row.candidate.file) else {
                return EntryResult::Skip;
            };
            if has_lone_surrogate_escape(&text) {
                return EntryResult::Fallback;
            }
            grok_summary_text(&text)
        }
        "amp" => {
            let Some(chunk) = first_chunk(&path) else {
                return EntryResult::Skip;
            };
            if has_lone_surrogate_escape(&chunk) {
                return EntryResult::Fallback;
            }
            amp_meta(&chunk)
        }
        _ => {
            let Some(chunk) = first_chunk(&path) else {
                return EntryResult::Skip;
            };
            if has_lone_surrogate_escape(&chunk) {
                return EntryResult::Fallback;
            }
            let cwd = match row.candidate.harness {
                "codex" => codex_cwd(&chunk),
                "pi" => pi_cwd(&chunk),
                _ => extract_cwd(&chunk),
            };
            let title = title_from_chunk(&chunk, row.candidate.harness);
            (cwd, title)
        }
    };
    let title = title.unwrap_or_else(|| fallback_title(&cwd));
    let cwd_exists = cwd.as_deref().map(Path::new).map(Path::exists).unwrap_or(false);
    EntryResult::Session(NativeSession {
        harness: row.candidate.harness.to_string(),
        session_id: row.candidate.session_id.clone(),
        cwd_exists,
        cwd,
        last_active: row.last_active,
        size_bytes: row.size_bytes,
        title,
        tracked: known.contains(&row.candidate.session_id),
        file: as_string(&path),
    })
}

/// Discover exactly as the TS implementation does, but with parallel stat
/// and first-chunk parsing.
pub fn discover_json(roots_json: &str, known_ids_json: &str) -> String {
    let roots: Roots = serde_json::from_str(roots_json).unwrap_or(Roots {
        claude_root: String::new(),
        codex_root: String::new(),
        pi_root: String::new(),
        amp_root: String::new(),
        grok_root: String::new(),
    });
    let known: HashSet<String> = serde_json::from_str::<Vec<String>>(known_ids_json)
        .unwrap_or_default()
        .into_iter()
        .collect();

    let mut results: Vec<NativeSession> = Vec::new();
    for harness in ["claude_code", "codex", "pi", "amp", "grok"] {
        let selected = harvest(&roots, harness);
        let parsed: Vec<EntryResult> = selected
            .par_iter()
            .map(|row| parse_entry(row, &known))
            .collect();
        if parsed.iter().any(|p| matches!(p, EntryResult::Fallback)) {
            // `null` makes nativeDiscover() return null, so the TS wrapper
            // runs the JS reference (which can hold lone surrogates).
            return "null".to_string();
        }
        // TS breaks only this inner loop, not the harness loop. Because the
        // check happens after the push, each later harness still contributes
        // exactly one session once the 240-result threshold is crossed.
        for item in parsed {
            if let EntryResult::Session(session) = item {
                results.push(session);
                if results.len() >= RESULT_BREAK {
                    break;
                }
            }
        }
    }
    results.sort_by(|a, b| b.last_active.total_cmp(&a.last_active));
    results.truncate(RESULT_CAP);
    serde_json::to_string(&results).unwrap_or_else(|_| "[]".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        sync::atomic::{AtomicUsize, Ordering as AtomicOrdering},
        time::{Duration, SystemTime},
    };

    static TMP_N: AtomicUsize = AtomicUsize::new(0);

    fn tmpdir(label: &str) -> PathBuf {
        let n = TMP_N.fetch_add(1, AtomicOrdering::Relaxed);
        let p = std::env::temp_dir().join(format!("txcript-{}-{}-{}", std::process::id(), label, n));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    fn touch(path: &Path, millis: u64) {
        let t = SystemTime::UNIX_EPOCH + Duration::from_millis(millis);
        fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(t)
            .unwrap();
    }

    fn write_file(path: &Path, contents: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, contents).unwrap();
    }

    fn padded(line: &str) -> String {
        format!("{}\n{}", line, "x".repeat(MIN_BYTES as usize))
    }

    fn ids(rows: &[Candidate]) -> Vec<String> {
        rows.iter().map(|c| c.session_id.clone()).collect()
    }

    // ---- layout / file-id rules -------------------------------------------

    #[test]
    fn claude_layout_and_ids() {
        let root = tmpdir("claude");
        let base = root.join("projects/Alpha");
        for name in ["ok-id.jsonl", "dots._-ok.jsonl", "bad name.jsonl", "plus+id.jsonl", "note.txt", ".jsonl"] {
            write_file(&base.join(name), "{}");
        }
        // A regular file where a project directory is expected is ignored.
        write_file(&root.join("projects/not-a-dir"), "{}");
        let mut got = claude_files(&as_string(&root));
        got.sort_by(|a, b| a.session_id.cmp(&b.session_id));
        assert_eq!(ids(&got), vec!["dots._-ok", "ok-id"]);
        assert!(got.iter().all(|c| c.harness == "claude_code"));
        assert!(got.iter().all(|c| c.file.ends_with(".jsonl")));
    }

    #[test]
    fn codex_layout_and_ids() {
        let root = tmpdir("codex");
        let day = root.join("sessions/2026/12/13");
        let good = "123e4567-e89b-12d3-a456-426614174000.jsonl";
        for name in [good, "not-a-uuid.jsonl", "123e4567-e89b-12d3-a456-426614174000.txt"] {
            write_file(&day.join(name), "{}");
        }
        let got = codex_files(&as_string(&root));
        assert_eq!(ids(&got), vec!["123e4567-e89b-12d3-a456-426614174000"]);
        assert_eq!(got[0].harness, "codex");
        assert!(got[0].file.ends_with(good));
    }

    #[test]
    fn pi_layout_and_ids() {
        let root = tmpdir("pi");
        let bucket = root.join("sessions");
        for name in ["name_id-1.jsonl", "plain.jsonl", "a_b_c.jsonl", "bad id.jsonl", "note.txt"] {
            write_file(&bucket.join(name), "{}");
        }
        write_file(&root.join("not-a-dir"), "{}");
        let mut got = pi_files(&as_string(&root));
        got.sort_by(|a, b| a.session_id.cmp(&b.session_id));
        assert_eq!(ids(&got), vec!["c", "id-1", "plain"]);
    }

    #[test]
    fn amp_layout_and_ids() {
        let root = tmpdir("amp");
        for name in ["T-abc.json", "T-x_y.z.json", "abc.json", "T-bad id.json", "T-missing"] {
            write_file(&root.join(name), "{}");
        }
        let mut got = amp_files(&as_string(&root));
        got.sort_by(|a, b| a.session_id.cmp(&b.session_id));
        assert_eq!(ids(&got), vec!["T-abc", "T-x_y.z"]);
    }

    #[test]
    fn grok_layout_and_primary_path() {
        let root = tmpdir("grok");
        let bucket = root.join("cwd-dir");
        write_file(&bucket.join("sess-1/summary.json"), "{}");
        write_file(&bucket.join("sess-2/chat_history.jsonl"), "{}");
        write_file(&bucket.join("sess-3/other.json"), "{}");
        write_file(&bucket.join("bad id/summary.json"), "{}");
        let mut got = grok_files(&as_string(&root));
        got.sort_by(|a, b| a.session_id.cmp(&b.session_id));
        assert_eq!(ids(&got), vec!["sess-1", "sess-2"]);
        assert!(got.iter().all(|c| c.harness == "grok"));

        let dir = bucket.join("sess-1");
        let dir_s = as_string(&dir);
        assert_eq!(as_string(&primary_path("grok", &dir_s)), as_string(&dir.join("summary.json")));
        write_file(&dir.join("chat_history.jsonl"), "{}");
        assert_eq!(
            as_string(&primary_path("grok", &dir_s)),
            as_string(&dir.join("chat_history.jsonl"))
        );
        assert_eq!(primary_path("amp", "/tmp/T-1.json"), PathBuf::from("/tmp/T-1.json"));
    }

    #[test]
    fn id_helpers() {
        assert!(uuidish("abc-123._"));
        assert!(!uuidish(""));
        assert!(!uuidish("a b"));
        assert!(safe_portable_id(&"a".repeat(256)));
        assert!(!safe_portable_id(&"a".repeat(257)));
        assert!(!safe_portable_id("bad/id"));
    }

    // ---- parsers ----------------------------------------------------------

    #[test]
    fn json_lines_and_extract_cwd() {
        let chunk = "not json\n{\"cwd\": \"/tmp/My\\u0020Project\"}\n{broken}\n [not an object]";
        let lines = json_lines(chunk);
        assert_eq!(lines.len(), 1);
        assert_eq!(extract_cwd(chunk).as_deref(), Some("/tmp/My Project"));
        assert_eq!(extract_cwd("no cwd here"), None);
    }

    #[test]
    fn codex_and_pi_cwd_use_first_matching_line() {
        let chunk = concat!(
            "{\"type\":\"session_meta\",\"payload\":{\"cwd\":\"\"}}\n",
            "{\"type\":\"session_meta\",\"payload\":{\"cwd\":\"/later\"}}\n"
        );
        assert_eq!(codex_cwd(chunk), None);
        assert_eq!(
            codex_cwd("{\"type\":\"session_meta\",\"payload\":{\"cwd\":\"/work\"}}").as_deref(),
            Some("/work")
        );
        let pi = "{\"type\":\"session\",\"cwd\":\"/pi\"}\n{\"type\":\"session\",\"cwd\":\"/later\"}";
        assert_eq!(pi_cwd(pi).as_deref(), Some("/pi"));
        assert_eq!(pi_cwd("{\"type\":\"session\"}"), None);
    }

    #[test]
    fn file_uri_decoding() {
        assert_eq!(file_uri_to_path("file:///Users/me/Proj").as_deref(), Some("/Users/me/Proj"));
        assert_eq!(file_uri_to_path("file://localhost/foo").as_deref(), Some("//localhost/foo"));
        assert_eq!(file_uri_to_path("file:///C:/Users/me").as_deref(), Some("C:/Users/me"));
        assert_eq!(file_uri_to_path("file:///Users/me/My%20Project").as_deref(), Some("/Users/me/My Project"));
        assert_eq!(file_uri_to_path("file:///bad%ZZ").as_deref(), Some("/bad%ZZ"));
        assert_eq!(file_uri_to_path("file://"), None);
        assert_eq!(file_uri_to_path("http://example.com"), None);
    }

    #[test]
    fn amp_meta_whole_document_and_regex_fallback() {
        let whole = r#"{"title":"  Amp Title  ","env":{"initial":{"trees":[{"uri":"file:///work/proj"}]}}}"#;
        let (cwd, title) = amp_meta(whole);
        assert_eq!(cwd.as_deref(), Some("/work/proj"));
        assert_eq!(title.as_deref(), Some("Amp Title"));

        let fallback = concat!(
            "{\"title\":\"Fallback Title\",",
            "\"env\":{\"initial\":{\"trees\":[{\"uri\":\"file:///other/place\"}]}}},",
            "\"messages\":[{\"title\":\"Ignored\",\"role\":\"user\"}]"
        );
        let (cwd, title) = amp_meta(fallback);
        assert_eq!(cwd.as_deref(), Some("/other/place"));
        assert_eq!(title.as_deref(), Some("Fallback Title"));
    }

    #[test]
    fn first_user_text_per_harness() {
        let claude = concat!(
            "{\"type\":\"user\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"  \"}]}}\n",
            "{\"type\":\"user\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"claude says\"}]}}\n"
        );
        // TS skips the blank text block and continues to the next user line.
        assert_eq!(first_user_text(&json_lines(claude), "claude_code").as_deref(), Some("claude says"));
        assert_eq!(
            first_user_text(&json_lines("{\"type\":\"user\",\"message\":{\"content\":\"plain text\"}}"), "claude_code").as_deref(),
            Some("plain text")
        );

        let codex = concat!(
            "{\"type\":\"response_item\",\"payload\":{\"type\":\"message\",\"role\":\"user\",\"content\":[{\"type\":\"x\",\"text\":\"codex hi\"}]}}\n"
        );
        assert_eq!(first_user_text(&json_lines(codex), "codex").as_deref(), Some("codex hi"));
        assert_eq!(
            first_user_text(&json_lines("{\"type\":\"response_item\"}"), "codex"),
            None
        );

        let pi = "{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":[\"pi hi\"]}}";
        assert_eq!(first_user_text(&json_lines(pi), "pi").as_deref(), Some("pi hi"));
        let amp = "{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"amp hi\"}]}";
        assert_eq!(first_user_text(&json_lines(amp), "amp").as_deref(), Some("amp hi"));
    }

    #[test]
    fn title_from_chunk_rules() {
        let claude = concat!(
            "{\"type\":\"summary\",\"summary\":\"  Claude Summary  \"}\n",
            "{\"type\":\"user\",\"message\":{\"content\":\"first\"}}\n"
        );
        assert_eq!(title_from_chunk(claude, "claude_code").as_deref(), Some("Claude Summary"));
        // A blank first summary does not fall through to a later one.
        let blank = concat!(
            "{\"type\":\"summary\",\"summary\":\"\"}\n",
            "{\"type\":\"summary\",\"summary\":\"Second\"}\n",
            "{\"type\":\"user\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"first user\"}]}}\n"
        );
        assert_eq!(title_from_chunk(blank, "claude_code").as_deref(), Some("first user"));

        let pi = concat!(
            "{\"type\":\"session_info\",\"name\":\" Pi Name \"}\n",
            "{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"first\"}}\n"
        );
        assert_eq!(title_from_chunk(pi, "pi").as_deref(), Some("Pi Name"));
        assert_eq!(title_from_chunk("{\"type\":\"user\",\"message\":{\"content\":\"  user title  \"}}", "claude_code").as_deref(), Some("user title"));
    }

    #[test]
    fn grok_summary_and_fallback_title() {
        let root = tmpdir("grok-summary");
        write_file(
            &root.join("summary.json"),
            r#"{"info":{"cwd":"/work/project","title":"  Grok Title  "}}"#,
        );
        let (cwd, title) = grok_summary(&as_string(&root));
        assert_eq!(cwd.as_deref(), Some("/work/project"));
        assert_eq!(title.as_deref(), Some("Grok Title"));

        write_file(&root.join("summary.json"), r#"{"info":{"title":"  "}}"#);
        let (_, title) = grok_summary(&as_string(&root));
        assert_eq!(title.as_deref(), Some(""));

        // Lossy UTF-8 like Node's `readFileSync(..., "utf8")`.
        fs::write(&root.join("summary.json"), b"{\"info\":{\"cwd\":\"/x\",\"title\":\"\xff\"}}").unwrap();
        let (cwd, title) = grok_summary(&as_string(&root));
        assert_eq!(cwd.as_deref(), Some("/x"));
        assert_eq!(title.as_deref(), Some("\u{fffd}"));

        assert_eq!(fallback_title(&Some("/a/b/c".to_string())), "Session in c");
        assert_eq!(fallback_title(&Some("C:\\a\\b\\".to_string())), "Session in b");
        assert_eq!(fallback_title(&None), "Untitled session");
    }

    #[test]
    fn cap120_counts_utf16_units() {
        assert_eq!(cap120(&"a".repeat(130)).len(), 120);
        let emojis = "😀".repeat(61);
        assert_eq!(cap120(&emojis), "😀".repeat(60));
    }

    #[test]
    fn first_chunk_is_bounded() {
        let root = tmpdir("chunk");
        let p = root.join("big.jsonl");
        write_file(&p, &"z".repeat((CHUNK_BYTES as usize) + 100));
        assert_eq!(first_chunk(&p).unwrap().len(), CHUNK_BYTES as usize);
        assert_eq!(first_chunk(&root.join("missing")), None);
    }

    #[test]
    fn mtime_ms_matches_nodes_formula() {
        // Regression: 1_798_207_310_445_499_181 ns is ~1.8e18, past f64's
        // 53-bit exact range, so folding secs+nanos into one count first rounds
        // to a multiple of 256 ns and lands 0.00024 ms away from Node — enough
        // to fail `deepStrictEqual` in roughly a third of runs. The expected
        // value is Node's `fs.statSync(...).mtimeMs` for this exact mtime.
        let root = tmpdir("mtime");
        let p = root.join("f.jsonl");
        write_file(&p, "{}");
        let t = SystemTime::UNIX_EPOCH + Duration::new(1_798_207_310, 445_499_181);
        fs::File::options()
            .write(true)
            .open(&p)
            .unwrap()
            .set_modified(t)
            .unwrap();
        let meta = fs::metadata(&p).unwrap();
        assert_eq!(mtime_ms(&meta), 1_798_207_310_445.4993);
    }

    #[test]
    fn lone_surrogate_escape_detection() {
        // JS JSON.parse accepts lone surrogates; serde_json rejects them.
        assert!(has_lone_surrogate_escape(r#"{"summary":"\ud800"}"#));
        assert!(has_lone_surrogate_escape(r#"{"summary":"\ud83d"}"#));
        assert!(has_lone_surrogate_escape(r#"{"summary":"\udc00"}"#));
        assert!(has_lone_surrogate_escape(r#"{"summary":"\uD800abc"}"#));
        assert!(has_lone_surrogate_escape(r#"{"summary":"\\\ud800"}"#));
        // Valid surrogate pair (U+1F600) is fine.
        assert!(!has_lone_surrogate_escape(r#"{"summary":"\ud83d\ude00"}"#));
        // An escaped backslash followed by literal text is not a lone surrogate.
        assert!(!has_lone_surrogate_escape(r#"{"text":"\\ud800"}"#));
        assert!(!has_lone_surrogate_escape(r#"{"summary":"café 😀"}"#));
    }

    #[test]
    fn discover_json_falls_back_on_lone_surrogate() {
        let root = tmpdir("surrogate");
        let project = root.join("claude/projects/Alpha");
        write_file(
            &project.join("claude-1.jsonl"),
            &padded(r#"{"type":"summary","summary":"\ud800 lone"}"#),
        );
        let roots = format!(
            r#"{{"claudeRoot":"{}","codexRoot":"","piRoot":"","ampRoot":"","grokRoot":""}}"#,
            as_string(&root.join("claude"))
        );
        // "null" tells the TS wrapper to use the JS reference implementation.
        assert_eq!(discover_json(&roots, "[]"), "null");
    }

    // ---- end-to-end -------------------------------------------------------

    #[test]
    fn discover_json_returns_all_five_harnesses() {
        let root = tmpdir("discover");
        let project = root.join("claude/projects/Alpha");
        write_file(
            &project.join("claude-1.jsonl"),
            &padded("{\"cwd\":\"/__txcript_no_such_dir__\",\"type\":\"summary\",\"summary\":\"Claude Title\"}\n{\"type\":\"user\",\"message\":{\"content\":\"hi\"}}"),
        );
        let codex = root.join("codex/sessions/2026/12/13");
        write_file(
            &codex.join("123e4567-e89b-12d3-a456-426614174000.jsonl"),
            &padded("{\"type\":\"session_meta\",\"payload\":{\"cwd\":\"/__txcript_no_such_dir__\"}}\n{\"type\":\"response_item\",\"payload\":{\"type\":\"message\",\"role\":\"user\",\"content\":[{\"text\":\"hi\"}]}}"),
        );
        let pi = root.join("pi/sessions");
        write_file(
            &pi.join("name_pi-1.jsonl"),
            &padded("{\"type\":\"session\",\"cwd\":\"/__txcript_no_such_dir__\"}\n{\"type\":\"session_info\",\"name\":\"Pi Title\"}"),
        );
        let amp_doc = format!(
            "{}{}\"}}",
            r#"{"title":"Amp Title","env":{"initial":{"trees":[{"uri":"file:///__txcript_no_such_dir__"}]}},"pad":""#,
            "x".repeat(MIN_BYTES as usize)
        );
        write_file(&root.join("amp/T-amp-1.json"), &amp_doc);
        let grok = root.join("grok/cwd/sess-1");
        write_file(&grok.join("summary.json"), r#"{"info":{"cwd":"/__txcript_no_such_dir__","title":"Grok Title"}}"#);
        write_file(&grok.join("chat_history.jsonl"), &"y".repeat(MIN_BYTES as usize));

        let roots = format!(
            r#"{{"claudeRoot":"{}","codexRoot":"{}","piRoot":"{}","ampRoot":"{}","grokRoot":"{}"}}"#,
            as_string(&root.join("claude")),
            as_string(&root.join("codex")),
            as_string(&root.join("pi")),
            as_string(&root.join("amp")),
            as_string(&root.join("grok")),
        );
        let raw = discover_json(&roots, r#"["claude-1"]"#);
        let parsed: Vec<Value> = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed.len(), 5);
        let by_harness = |h: &str| {
            parsed
                .iter()
                .find(|s| s["harness"].as_str() == Some(h))
                .expect("harness present")
        };
        assert_eq!(by_harness("claude_code")["title"], "Claude Title");
        assert_eq!(by_harness("claude_code")["tracked"], true);
        assert_eq!(by_harness("claude_code")["sessionId"], "claude-1");
        assert_eq!(by_harness("codex")["sessionId"], "123e4567-e89b-12d3-a456-426614174000");
        assert_eq!(by_harness("pi")["sessionId"], "pi-1");
        assert_eq!(by_harness("amp")["title"], "Amp Title");
        assert_eq!(by_harness("grok")["title"], "Grok Title");
        assert_eq!(by_harness("grok")["file"], as_string(&grok.join("chat_history.jsonl")));
        assert!(parsed.iter().all(|s| s["cwdExists"].as_bool() == Some(false)));
        for row in &parsed {
            assert!(row.as_object().unwrap().contains_key("file"));
            assert!(row.as_object().unwrap().contains_key("lastActive"));
        }
    }

    #[test]
    fn min_bytes_and_result_caps() {
        let root = tmpdir("caps");
        let claude = root.join("claude/projects/Alpha");
        // A too-small file is skipped.
        write_file(&claude.join("tiny.jsonl"), "{}");
        let mut newest = 0u64;
        for i in 0..241u64 {
            let p = claude.join(format!("{:04}.jsonl", i));
            write_file(&p, &padded("{\"cwd\":\"/__txcript_no_such_dir__\",\"type\":\"summary\",\"summary\":\"S\"}"));
            let ms = 1_000_000 + i;
            touch(&p, ms);
            newest = ms;
        }
        let codex = root.join("codex/sessions/2026/12/13");
        let cp = codex.join("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl");
        write_file(&cp, &padded("{\"type\":\"session_meta\",\"payload\":{\"cwd\":\"/__txcript_no_such_dir__\"}}"));
        touch(&cp, newest + 1);

        let roots = format!(
            r#"{{"claudeRoot":"{}","codexRoot":"{}","piRoot":"{}","ampRoot":"{}","grokRoot":"{}"}}"#,
            as_string(&root.join("claude")),
            as_string(&root.join("codex")),
            as_string(&root.join("pi")),
            as_string(&root.join("amp")),
            as_string(&root.join("grok")),
        );
        let raw = discover_json(&roots, "[]");
        let parsed: Vec<Value> = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed.len(), RESULT_CAP);
        // TS lets later harnesses add one result after the 240 break, so the
        // freshest Codex session makes the final top-120 cut.
        assert_eq!(
            parsed[0]["sessionId"].as_str(),
            Some("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")
        );
        assert!(parsed.iter().all(|s| s["sessionId"] != "tiny"));
    }
}
