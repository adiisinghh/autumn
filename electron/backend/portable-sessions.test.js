"use strict";
// layer-1 tests for the portable-session layer (docs/architecture/sessions.md): the sessions the
// OTHER agents wrote on this machine.
//
// The stores are REAL: the test lays out the directory layouts in a temp
// dir (Claude Code, Codex, Pi, Amp, Grok) and the discovery really reads
// them — the titles, the cwds, the sizes and the content hits all come out of
// the actual files.
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
require("../ts-register");
const { useTempUserData } = require("./store.ts");

const {
  defaultRoots,
  discoverPortableSessions,
  discoverPortableSessionsTs,
  searchPortableSessions,
  searchTranscriptLines,
  folderFacts,
  folderFactRoots,
  readSessionLibrary,
  writeSessionLibrary,
  libraryEntryKey,
  claudeFiles,
  codexFiles,
  piFiles,
  ampFiles,
  grokFiles,
  titleFromChunk,
  extractCwd,
  codexCwdFromChunk,
  piCwdFromChunk,
  ampMetaFromChunk,
  fallbackTitle,
  PORTABLE_HARNESSES,
} = require("./portable-sessions.ts");
const {
  loadTxcript,
  nativeDiscover,
  nativeSearchFiles,
  isAsciiPattern,
} = require("./txcript.ts");

const CLAUDE_UUID = "11111111-2222-3333-4444-555555555555";
const CODEX_UUID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

/** Lay out the store layouts in a temp dir and point the roots at it. */
function makeStores() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "autumn-stores-"));
  const claudeRoot = path.join(home, ".claude");
  const codexRoot = path.join(home, ".codex");
  const piRoot = path.join(home, ".pi-sessions");
  const ampRoot = path.join(home, "amp-threads");
  const grokHome = path.join(home, ".grok");
  const grokRoot = path.join(grokHome, "sessions");

  // Claude Code: <root>/projects/<project>/<uuid>.jsonl
  const claudeDir = path.join(claudeRoot, "projects", "-home-user-proj");
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.writeFileSync(
    path.join(claudeDir, `${CLAUDE_UUID}.jsonl`),
    [
      JSON.stringify({ type: "summary", summary: "Claude summary title" }),
      JSON.stringify({ type: "user", message: { content: "a claude needle" } }),
    ].join("\n") + "\n" + "x".repeat(600),
    "utf8",
  );

  // Codex: <root>/sessions/<y>/<m>/<d>/<uuid>.jsonl
  const codexDir = path.join(codexRoot, "sessions", "2026", "01", "02");
  fs.mkdirSync(codexDir, { recursive: true });
  fs.writeFileSync(
    path.join(codexDir, `${CODEX_UUID}.jsonl`),
    [
      JSON.stringify({ type: "session_meta", payload: { cwd: "/tmp" } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ text: "codex needle" }] } }),
    ].join("\n") + "\n" + "y".repeat(600),
    "utf8",
  );

  // Pi: <root>/<dir>/<name>_<id>.jsonl
  const piDir = path.join(piRoot, "somedir");
  fs.mkdirSync(piDir, { recursive: true });
  fs.writeFileSync(
    path.join(piDir, "run_abcdef.jsonl"),
    [
      JSON.stringify({ type: "session", cwd: "/tmp" }),
      JSON.stringify({ type: "message", message: { role: "user", content: "pi hello" } }),
    ].join("\n") + "\n" + "z".repeat(600),
    "utf8",
  );

  // Amp: <root>/T-<id>.json
  fs.mkdirSync(ampRoot, { recursive: true });
  fs.writeFileSync(
    path.join(ampRoot, "T-ampthread.json"),
    JSON.stringify({ title: "Amp thread title", env: { initial: { trees: [{ uri: "file:///tmp" }] } } }) + " ".repeat(600),
    "utf8",
  );

  // Grok: <root>/<cwdDir>/<sessionId>/{summary.json,chat_history.jsonl}
  const grokDir = path.join(grokRoot, "cwdhash", "groksession1");
  fs.mkdirSync(grokDir, { recursive: true });
  fs.writeFileSync(
    path.join(grokDir, "summary.json"),
    JSON.stringify({ info: { cwd: "/tmp", title: "Grok thread title" } }),
    "utf8",
  );
  fs.writeFileSync(path.join(grokDir, "chat_history.jsonl"), JSON.stringify({ role: "user", content: "grok hello" }) + "\n" + "q".repeat(600), "utf8");

  process.env.CLAUDE_CONFIG_DIR = claudeRoot;
  process.env.CODEX_HOME = codexRoot;
  process.env.PI_CODING_AGENT_SESSION_DIR = piRoot;
  process.env.AMP_THREADS_DIR = ampRoot;
  process.env.GROK_HOME = grokHome;
  return { home, claudeRoot, codexRoot, piRoot, ampRoot, grokRoot };
}

const ENV_KEYS = ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "PI_CODING_AGENT_SESSION_DIR", "AMP_THREADS_DIR", "GROK_HOME"];

beforeEach(() => {
  useTempUserData();
  for (const key of ENV_KEYS) delete process.env[key];
});

// ---------------------------------------------------------------------------
// native/TS parity helpers
// ---------------------------------------------------------------------------

const rootsOf = (stores) => ({
  claudeRoot: stores.claudeRoot,
  codexRoot: stores.codexRoot,
  piRoot: stores.piRoot,
  ampRoot: stores.ampRoot,
  grokRoot: stores.grokRoot,
});

/** Append a >300-char matching line and an uppercase-accented line to Claude. */
function withExtraHits(stores) {
  const file = path.join(stores.claudeRoot, "projects", "-home-user-proj", `${CLAUDE_UUID}.jsonl`);
  fs.appendFileSync(file, `\nneedle ${"L".repeat(400)}\nUnicode CAFÉ needle\n`, "utf8");
  return stores;
}

const HIT_LINE_CAP = 300;
const capHit = (line) => (line.length > HIT_LINE_CAP ? `${line.slice(0, HIT_LINE_CAP)} …` : line);
const metaHit = (s, q) =>
  s.title.toLowerCase().includes(q) ||
  (s.cwd ?? "").toLowerCase().includes(q) ||
  s.sessionId.toLowerCase().includes(q);

/** The TS reference path, computed only from exported TS functions + real files. */
function tsReferenceSearch(pattern, roots, known) {
  const all = discoverPortableSessionsTs(roots, known);
  const q = pattern.trim().toLowerCase();
  if (!q) return all.map((s) => ({ ...s, hits: [] }));
  const out = [];
  let opened = 0;
  for (const s of all) {
    let hits = [];
    if (opened < 60 && s.sizeBytes <= 1_500_000 && s.file) {
      opened++;
      try {
        hits = searchTranscriptLines(fs.readFileSync(s.file, "utf8"), pattern).slice(0, 3).map(capHit);
      } catch {
        hits = [];
      }
    }
    if (hits.length || metaHit(s, q)) out.push({ ...s, hits });
  }
  return out;
}

/** The native path, computed only from the exported native helpers. */
function nativeReferenceSearch(pattern, roots, known, native) {
  const raw = nativeDiscover(native, roots, known);
  assert.ok(raw && Array.isArray(raw), "the addon returned a discovery array");
  const all = raw.map((s) => ({
    harness: s.harness,
    sessionId: s.sessionId,
    cwd: s.cwd,
    cwdExists: s.cwdExists,
    lastActive: s.lastActive,
    sizeBytes: s.sizeBytes,
    title: s.title,
    tracked: s.tracked,
    ...(s.file ? { file: s.file } : {}),
  }));
  const q = pattern.trim().toLowerCase();
  if (!q) return all.map((s) => ({ ...s, hits: [] }));
  const specs = [];
  for (const s of all) {
    if (specs.length >= 60 || s.sizeBytes > 1_500_000 || !s.file) continue;
    specs.push({ key: `${s.harness}:${s.sessionId}`, path: s.file });
  }
  const byKey = new Map(nativeSearchFiles(native, pattern, specs).map((r) => [r.key, r.hits]));
  const out = [];
  for (const s of all) {
    const hits = (byKey.get(`${s.harness}:${s.sessionId}`) ?? []).slice(0, 3).map(capHit);
    if (hits.length || metaHit(s, q)) out.push({ ...s, hits });
  }
  return out;
}

// ---------------------------------------------------------------------------
// the roots
// ---------------------------------------------------------------------------

test("defaultRoots honours the environment overrides (the)", () => {
  process.env.CLAUDE_CONFIG_DIR = "/claude";
  process.env.CODEX_HOME = "/codex";
  process.env.PI_CODING_AGENT_SESSION_DIR = "/pi";
  process.env.AMP_THREADS_DIR = "/amp";
  process.env.GROK_HOME = "/grok";
  const roots = defaultRoots("/home/user");
  assert.equal(roots.claudeRoot, "/claude");
  assert.equal(roots.codexRoot, "/codex");
  assert.equal(roots.piRoot, "/pi");
  assert.equal(roots.ampRoot, "/amp");
  assert.equal(roots.grokRoot, path.join("/grok", "sessions"));
});

test("defaultRoots falls back to the home folders", () => {
  const roots = defaultRoots("/home/user");
  assert.equal(roots.claudeRoot, path.join("/home/user", ".claude"));
  assert.equal(roots.codexRoot, path.join("/home/user", ".codex"));
  assert.equal(roots.piRoot, path.join("/home/user", ".pi", "agent", "sessions"));
  assert.equal(roots.grokRoot, path.join("/home/user", ".grok", "sessions"));
});

// ---------------------------------------------------------------------------
// the discovery
// ---------------------------------------------------------------------------

test("the discovery finds every harness' sessions, with the real titles and cwds", () => {
  makeStores();
  const sessions = discoverPortableSessions(defaultRoots(), new Set());
  assert.ok(sessions.length >= 5, `expected the 5 stores to be found, got ${sessions.length}`);
  const byHarness = Object.fromEntries(sessions.map((s) => [s.harness, s]));

  assert.equal(byHarness.claude_code.title, "Claude summary title");
  assert.equal(byHarness.codex.cwd, "/tmp");
  assert.equal(byHarness.pi.cwd, "/tmp");
  assert.equal(byHarness.amp.title, "Amp thread title");
  assert.equal(byHarness.amp.cwd, "/tmp");
  assert.equal(byHarness.grok.title, "Grok thread title");
  for (const s of sessions) {
    assert.ok(s.sizeBytes > 0, `${s.sessionId} has a real size`);
    assert.ok(s.lastActive > 0, `${s.sessionId} has a real mtime`);
    assert.equal(typeof s.cwdExists, "boolean");
  }
});

test("the discovery marks the sessions autumn already tracks", () => {
  makeStores();
  const sessions = discoverPortableSessions(defaultRoots(), new Set([CLAUDE_UUID]));
  const claude = sessions.find((s) => s.harness === "claude_code");
  assert.equal(claude.tracked, true);
  const codex = sessions.find((s) => s.harness === "codex");
  assert.equal(codex.tracked, false);
});

test("a file smaller than the floor is skipped", () => {
  const stores = makeStores();
  fs.writeFileSync(path.join(stores.claudeRoot, "projects", "-home-user-proj", "tiny.jsonl"), "{}", "utf8");
  const sessions = discoverPortableSessions(defaultRoots(), new Set());
  assert.equal(sessions.some((s) => s.sessionId === "tiny"), false);
});

test("the per-harness file readers follow the layouts", () => {
  const stores = makeStores();
  assert.equal(claudeFiles(stores.claudeRoot).length, 1);
  assert.equal(claudeFiles(stores.claudeRoot)[0].sessionId, CLAUDE_UUID);
  assert.equal(codexFiles(stores.codexRoot).length, 1);
  assert.equal(codexFiles(stores.codexRoot)[0].sessionId, CODEX_UUID);
  assert.equal(piFiles(stores.piRoot).length, 1);
  assert.equal(piFiles(stores.piRoot)[0].sessionId, "abcdef");
  assert.equal(ampFiles(stores.ampRoot).length, 1);
  assert.equal(ampFiles(stores.ampRoot)[0].sessionId, "T-ampthread");
  assert.equal(grokFiles(stores.grokRoot).length, 1);
  assert.equal(grokFiles(stores.grokRoot)[0].sessionId, "groksession1");
  // A missing store is simply empty.
  assert.deepEqual(claudeFiles("/nope/nothing"), []);
});

test("the TS reference deep-equals the native discovery path for all five layouts", () => {
  const roots = rootsOf(makeStores());
  const known = new Set([CLAUDE_UUID]);
  const fromTs = discoverPortableSessionsTs(roots, known);
  assert.equal(fromTs.length, 5, "all five harness layouts were discovered");
  assert.deepEqual(
    [...new Set(fromTs.map((s) => s.harness))].sort(),
    ["amp", "claude_code", "codex", "grok", "pi"],
  );
  // The public wrapper is the native path whenever the addon is installed.
  // When it is absent, assert honestly that the wrapper still equals the TS
  // reference — that is the whole point of the fallback.
  const native = loadTxcript();
  assert.deepEqual(discoverPortableSessions(roots, known), fromTs);
  if (!native) return; // addon not built on this machine: skip native assertions
  const raw = nativeDiscover(native, roots, known);
  assert.ok(raw && Array.isArray(raw), "the addon returned the discovered sessions");
  const mapped = raw.map((s) => ({
    harness: s.harness,
    sessionId: s.sessionId,
    cwd: s.cwd,
    cwdExists: s.cwdExists,
    lastActive: s.lastActive,
    sizeBytes: s.sizeBytes,
    title: s.title,
    tracked: s.tracked,
    ...(s.file ? { file: s.file } : {}),
  }));
  assert.deepEqual(mapped, fromTs, "direct native discovery matches the TS reference");
});

test("native discovery rejects malformed addon data and the wrapper never throws", () => {
  const roots = { claudeRoot: "/c", codexRoot: "/x", piRoot: "/p", ampRoot: "/a", grokRoot: "/g" };
  const base = { searchTranscriptLines: () => [], searchTranscriptFiles: () => "[]" };
  const bad = [
    { ...base, discover: () => "not json" },
    { ...base, discover: () => JSON.stringify({ sessions: [] }) },
    { ...base, discover: () => JSON.stringify([null]) },
    { ...base, discover: () => JSON.stringify([{ harness: "claude_code" }]) },
    {
      ...base,
      discover: () =>
        JSON.stringify([
          { harness: "bogus", sessionId: "x", cwd: null, cwdExists: false, lastActive: 1, sizeBytes: 1, title: "t", tracked: false, file: "f" },
        ]),
    },
    { ...base, discover: () => { throw new Error("addon crashed"); } },
  ];
  for (const addon of bad) {
    assert.equal(nativeDiscover(addon, roots, new Set()), null, "bad data is rejected, not thrown");
  }
  assert.ok(Array.isArray(discoverPortableSessionsTs(roots, new Set())), "the TS path is unaffected");
});

// ---------------------------------------------------------------------------
// the search
// ---------------------------------------------------------------------------

test("the search finds the content hits AND the metadata hits", async () => {
  makeStores();
  const byContent = await searchPortableSessions("needle", defaultRoots(), new Set());
  assert.ok(byContent.length >= 2, "both the claude and the codex transcript match");
  const claude = byContent.find((s) => s.harness === "claude_code");
  assert.ok(claude.hits.length > 0, "the transcript lines are really returned");
  assert.match(claude.hits[0], /needle/);

  const byTitle = await searchPortableSessions("Grok thread", defaultRoots(), new Set());
  assert.ok(byTitle.some((s) => s.harness === "grok"), "a title match is found");
});

test("an empty pattern lists everything with no hits", async () => {
  makeStores();
  const all = await searchPortableSessions("   ", defaultRoots(), new Set());
  assert.ok(all.length >= 5);
  for (const s of all) assert.deepEqual(s.hits, []);
});

test("searchTranscriptLines returns the matching lines", () => {
  const text = "one\ntwo needle\nthree\nfour needle\n";
  const hits = searchTranscriptLines(text, "needle");
  assert.equal(hits.length, 2);
  assert.match(hits[0], /two needle/);
  assert.deepEqual(searchTranscriptLines(text, "nothing"), []);
});

test("the native txcript helper matches the TS line matcher when installed", () => {
  const native = loadTxcript();
  if (!native) return; // the optional addon is not built on this machine
  for (const [text, pattern] of [
    ["one\nNeedle here\n\nNEEDLE again\n", "needle"],
    ["alpha\nbeta\n", "nothing"],
    ["cwd=/tmp/x\nneedle: the finder\n", "the finder"],
  ]) {
    assert.deepEqual(
      native.searchTranscriptLines(text, pattern),
      searchTranscriptLines(text, pattern),
      `parity for ${pattern}`,
    );
  }
});

test("full search results match on the TS and native paths, including the 300-char cap", async () => {
  const roots = rootsOf(withExtraHits(makeStores()));
  const known = new Set([CLAUDE_UUID]);
  const pattern = "needle";
  const fromTs = tsReferenceSearch(pattern, roots, known);
  const claude = fromTs.find((s) => s.harness === "claude_code");
  assert.ok(
    claude.hits.some((h) => h.length > HIT_LINE_CAP && h.endsWith(" …")),
    "a matching line longer than 300 chars is capped",
  );

  const native = loadTxcript();
  // Production `searchPortableSessions` is the native path when the addon is
  // installed; with it absent it already IS the TS path. No env toggling, no
  // cache hacking — just compare against the explicitly-built references.
  assert.deepEqual(await searchPortableSessions(pattern, roots, known), fromTs);
  if (!native) return; // honest skip: no addon, so no native assertions
  assert.equal(isAsciiPattern(pattern), true, "an ASCII pattern may use the native matcher");
  assert.deepEqual(nativeReferenceSearch(pattern, roots, known, native), fromTs, "native helpers match the TS reference");
});

test("Unicode patterns stay on the TS path (the native matcher is ASCII-only)", async () => {
  assert.equal(isAsciiPattern("needle"), true);
  assert.equal(isAsciiPattern(" needle "), true);
  assert.equal(isAsciiPattern("café"), false);
  assert.equal(isAsciiPattern("日本語"), false);
  // Functional proof: TS lowercases non-ASCII, so an uppercase accented
  // needle still matches. The native ascii-case matcher would NOT fold É,
  // so this only passes because "café" is routed to the TS line matcher.
  const roots = rootsOf(withExtraHits(makeStores()));
  const result = await searchPortableSessions("café", roots, new Set());
  const claude = result.find((s) => s.harness === "claude_code");
  assert.ok(claude && claude.hits.some((h) => h.includes("CAFÉ")), "the accented hit came from the TS path");
});

// ---------------------------------------------------------------------------
// the parsers
// ---------------------------------------------------------------------------

test("the transcript parsers are the contract's", () => {
  assert.equal(extractCwd('{"cwd":"/home/x"}'), "/home/x");
  assert.equal(extractCwd("no cwd here"), null);
  assert.equal(codexCwdFromChunk('{"type":"session_meta","payload":{"cwd":"/c"}}'), "/c");
  assert.equal(piCwdFromChunk('{"type":"session","cwd":"/p"}'), "/p");
  const amp = ampMetaFromChunk('{"title":"T","env":{"initial":{"trees":[{"uri":"file:///a/b"}]}}}');
  assert.equal(amp.title, "T");
  assert.equal(amp.cwd, "/a/b");
  assert.equal(titleFromChunk('{"type":"summary","summary":"S"}', "claude_code"), "S");
  assert.equal(titleFromChunk('{"type":"message","message":{"role":"user","content":"hi"}}', "pi"), "hi");
  assert.equal(fallbackTitle("/home/user/project"), "Session in project");
  assert.equal(fallbackTitle(null), "Untitled session");
});

// ---------------------------------------------------------------------------
// the library file
// ---------------------------------------------------------------------------

test("the library index is written and read back", () => {
  const dir = useTempUserData();
  assert.deepEqual(readSessionLibrary(), [], "no index yet");
  writeSessionLibrary([
    { sessionId: "s1", sourceId: "claude_code", title: "One", lastActive: 5, harness: "claude_code" },
    { sessionId: "s2", sourceId: "codex", title: "Two", lastActive: 6, harness: "codex" },
  ]);
  const rows = readSessionLibrary();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, "One");
  assert.ok(fs.existsSync(path.join(dir, "session-library.json")));
  assert.equal(libraryEntryKey(rows[0]), "claude_code claude_code s1");
});

test("a damaged library file is preserved and reported", () => {
  const dir = useTempUserData();
  fs.writeFileSync(path.join(dir, "session-library.json"), "not json at all", "utf8");
  const rows = readSessionLibrary();
  assert.deepEqual(rows, []);
  const preserved = fs.readdirSync(dir).filter((f) => f.includes("corrupt"));
  assert.equal(preserved.length, 1, "the damaged file is kept for diagnosis");
});

// ---------------------------------------------------------------------------
// the folder facts
// ---------------------------------------------------------------------------

test("the folder facts tell a folder from a repository from a missing path", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "autumn-facts-"));
  const repo = path.join(dir, "repo");
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
  const facts = folderFacts([repo, dir, path.join(dir, "ghost")], folderFactRoots());
  assert.equal(facts.length, 3);
  assert.equal(facts[0].kind, "repository", "a folder with a .git is a repository");
  assert.equal(facts[0].name, "repo");
  assert.equal(facts[1].kind, "folder");
  assert.equal(facts[2].kind, "missing");
});

test("the folder facts flag the home folder and the temporary folders", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "autumn-home-"));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "autumn-tmp-"));
  const inside = path.join(tmp, "inside");
  fs.mkdirSync(inside, { recursive: true });
  const roots = { home, generated: [tmp], system: [] };
  const facts = folderFacts([home, inside], roots);
  assert.equal(facts[0].home, true, "the home folder is flagged");
  assert.equal(facts[1].home, false);
  assert.equal(facts[1].temporary, true, "a folder INSIDE a temporary root is flagged");
});

test("the folder facts ignore a relative path and de-duplicate", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "autumn-facts-"));
  const facts = folderFacts(["relative", dir, dir], folderFactRoots());
  assert.equal(facts.length, 1, "the relative path is dropped and the duplicate collapses");
});

// ---------------------------------------------------------------------------
// the harness list
// ---------------------------------------------------------------------------

test("the portable harnesses are the contract's", () => {
  assert.deepEqual([...PORTABLE_HARNESSES], ["claude_code", "codex", "pi", "amp", "grok"]);
});
