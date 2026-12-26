// autumn — baseline benchmark for the session library content search.
//
// Generates ONE synthetic Claude Code transcript store in a temp dir, points the
// portable-session roots at it, and times two things in plain Node (no network,
// no Electron, no display):
//
//   * discovery+search — searchPortableSessions(), i.e. native discover + native
//     content search (or the TS fallback when the addon is absent/disabled);
//   * search-only      — just the content-search phase over the same fixed file
//     list, so the search speedup is isolated from discovery.
//
// Both are measured with the native addon enabled and with
// AUTUMN_DISABLE_TXCRIPT=1. `loadTxcript()` caches its decision per process, so
// each configuration runs in a fresh child process; the fixture is created once
// by the parent and shared via BENCH_ROOT. Run: npm run bench:sessions

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const rootDir = join(here, "..");
const script = fileURLToPath(import.meta.url);

const FILES = Number(process.env.BENCH_FILES ?? 40);
const BYTES = Number(process.env.BENCH_BYTES ?? 200_000);
const SAMPLES = Number(process.env.BENCH_SAMPLES ?? 5);
const PATTERN = "needle";
const SEARCH_FILES_CAP = 60; // mirrors portable-sessions.ts
const SEARCH_MAX_BYTES = 1_500_000; // mirrors portable-sessions.ts
const RESULT_MARKER = "AUTUMN_BENCH_RESULT:";

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const fmt = (ms) => `${ms.toFixed(1)} ms`;
const pad = (v, n = 24) => String(v).padEnd(n);
const countHits = (rows) => rows.reduce((n, r) => n + (r.hits?.length ?? 0), 0);

/** Build the synthetic store once; every child reuses it through BENCH_ROOT. */
function makeFixture(root) {
  const claude = join(root, "claude");
  const demo = join(claude, "projects", "demo");
  mkdirSync(demo, { recursive: true });

  const line = JSON.stringify({ type: "user", message: { content: `needle ${"x".repeat(80)}` }, cwd: demo });
  const filler = JSON.stringify({ type: "assistant", message: { content: "y".repeat(120) } });
  const body = [JSON.stringify({ type: "summary", summary: "bench session" })];
  let bytes = body[0].length;
  while (bytes < BYTES) {
    body.push(bytes % 4 === 0 ? line : filler);
    bytes += body[body.length - 1].length + 1;
  }

  for (let i = 1; i <= FILES; i++) {
    const id = `${String(i).padStart(8, "0")}-1111-2222-3333-${String(i).padStart(12, "0")}`;
    writeFileSync(join(demo, `${id}.jsonl`), body.join("\n"), "utf8");
  }
  return claude;
}

/** Isolate every harness root so the benchmark never reads the user's stores. */
function isolateRoots(root) {
  for (const key of ["CODEX_HOME", "PI_CODING_AGENT_SESSION_DIR", "AMP_THREADS_DIR", "GROK_HOME"]) {
    process.env[key] = join(root, key.toLowerCase());
  }
  process.env.CLAUDE_CONFIG_DIR = join(root, "claude");
}

/** The child: one fresh module cache, one native/disabled decision, both modes. */
async function runWorker() {
  const root = process.env.BENCH_ROOT;
  if (!root) {
    console.error("[bench] BENCH_ROOT is required in worker mode");
    process.exit(1);
  }
  isolateRoots(root);

  require(join(rootDir, "electron", "ts-register"));
  const sessions = require(join(rootDir, "electron", "backend", "portable-sessions.ts"));
  const { loadTxcript, nativeSearchFiles, isAsciiPattern } = require(join(rootDir, "electron", "backend", "txcript.ts"));
  const native = loadTxcript(); // null when disabled or the optional addon is absent

  // The search-only phase uses the exact file list discovery would hand to the
  // search phase, built straight from the fixture (no discovery in the timing).
  const demo = join(root, "claude", "projects", "demo");
  const specs = readdirSync(demo)
    .filter((f) => f.endsWith(".jsonl"))
    .sort()
    .map((f) => ({ key: `claude_code:${f.slice(0, -".jsonl".length)}`, path: join(demo, f) }))
    .filter((s) => statSync(s.path).size <= SEARCH_MAX_BYTES)
    .slice(0, SEARCH_FILES_CAP);

  const full = () => sessions.searchPortableSessions(PATTERN);
  const search = () =>
    native && isAsciiPattern(PATTERN)
      ? nativeSearchFiles(native, PATTERN, specs)
      : specs.map((s) => ({ hits: sessions.searchTranscriptLines(readFileSync(s.path, "utf8"), PATTERN) }));

  // Warm up the module graph and the OS page cache before timing.
  await full();
  search();

  const fullSamples = [];
  const searchSamples = [];
  let fullHits = 0;
  let searchHits = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const t = performance.now();
    const rows = await full();
    fullSamples.push(performance.now() - t);
    if (i === 0) fullHits = countHits(rows);
  }
  for (let i = 0; i < SAMPLES; i++) {
    const t = performance.now();
    const rows = search();
    searchSamples.push(performance.now() - t);
    if (i === 0) searchHits = countHits(rows);
  }

  console.log(
    RESULT_MARKER +
      JSON.stringify({
        nativeLoaded: !!native,
        files: specs.length,
        full: { samples: fullSamples, hits: fullHits },
        search: { samples: searchSamples, hits: searchHits },
      }),
  );
}

/** The parent: create the fixture, run both configurations, print one report. */
function runParent() {
  const root = mkdtempSync(join(tmpdir(), "autumn-search-bench-"));
  const claude = makeFixture(root);
  const results = {};

  for (const mode of ["native", "disabled"]) {
    const env = { ...process.env, BENCH_ROOT: root, BENCH_MODE: mode, AUTUMN_BENCH_WORKER: "1" };
    if (mode === "disabled") env.AUTUMN_DISABLE_TXCRIPT = "1";
    else delete env.AUTUMN_DISABLE_TXCRIPT;

    const child = spawnSync(process.execPath, [script], {
      env,
      cwd: process.cwd(),
      encoding: "utf8",
    });
    if (child.status !== 0) {
      console.error(`[bench] ${mode} worker failed (exit ${child.status}):\n${child.stderr ?? child.stdout ?? ""}`);
      process.exit(child.status ?? 1);
    }
    const line = (child.stdout ?? "").split("\n").find((l) => l.startsWith(RESULT_MARKER));
    if (!line) {
      console.error(`[bench] ${mode} worker produced no result:\n${child.stdout}\n${child.stderr ?? ""}`);
      process.exit(1);
    }
    results[mode] = JSON.parse(line.slice(RESULT_MARKER.length));
  }

  const n = results.native;
  const d = results.disabled;
  const m = (r, phase) => median(r[phase].samples);

  console.log(`files: ${FILES} × ${BYTES} bytes  (${n.files} searched, root: ${claude})`);
  console.log(
    n.nativeLoaded
      ? "addon: native txcript loaded"
      : "addon: NOT loaded — the 'native' column is the TypeScript fallback",
  );
  console.log();
  console.log(`${pad("mode", 28)}${pad("discovery+search")}${pad("search-only")}`);
  console.log(`${pad("native (txcript)", 28)}${pad(fmt(m(n, "full")))}${pad(fmt(m(n, "search")))}`);
  console.log(`${pad("AUTUMN_DISABLE_TXCRIPT=1", 28)}${pad(fmt(m(d, "full")))}${pad(fmt(m(d, "search")))}`);
  console.log(
    `${pad("speedup (disabled / native)", 28)}${pad(`${(m(d, "full") / m(n, "full")).toFixed(2)}x`)}${pad(`${(m(d, "search") / m(n, "search")).toFixed(2)}x`)}`,
  );
  console.log();
  console.log(`hits: discovery+search ${n.full.hits} (native) / ${d.full.hits} (disabled); search-only ${n.search.hits} / ${d.search.hits}`);
  console.log(`samples (ms): native full ${n.full.samples.map((s) => s.toFixed(1)).join(", ")}`);
  console.log(`samples (ms): native search ${n.search.samples.map((s) => s.toFixed(1)).join(", ")}`);
  console.log(`samples (ms): disabled full ${d.full.samples.map((s) => s.toFixed(1)).join(", ")}`);
  console.log(`samples (ms): disabled search ${d.search.samples.map((s) => s.toFixed(1)).join(", ")}`);
}

if (process.env.AUTUMN_BENCH_WORKER === "1") await runWorker();
else runParent();
