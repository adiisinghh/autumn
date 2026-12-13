// autumn — baseline benchmark for the session library content search.
//
// Generates a synthetic Claude Code transcript store in a temp dir, points the
// portable-session roots at it, and times `searchPortableSessions()` in plain
// Node. No network, no Electron, no display. Run: npm run bench:sessions

import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = mkdtempSync(join(tmpdir(), "autumn-search-bench-"));
const claude = join(root, "claude");
mkdirSync(join(claude, "projects", "demo"), { recursive: true });

const FILES = Number(process.env.BENCH_FILES ?? 40);
const BYTES = Number(process.env.BENCH_BYTES ?? 200_000);
const line = JSON.stringify({ type: "user", message: { content: `needle ${"x".repeat(80)}` }, cwd: join(claude, "projects", "demo") });
const filler = JSON.stringify({ type: "assistant", message: { content: "y".repeat(120) } });
const body = [JSON.stringify({ type: "summary", summary: "bench session" })];
let bytes = body[0].length;
while (bytes < BYTES) {
  body.push(bytes % 4 === 0 ? line : filler);
  bytes += body[body.length - 1].length + 1;
}

for (let i = 1; i <= FILES; i++) {
  const id = `${String(i).padStart(8, "0")}-1111-2222-3333-${String(i).padStart(12, "0")}`;
  writeFileSync(join(claude, "projects", "demo", `${id}.jsonl`), body.join("\n"), "utf8");
}

// Isolate every harness root so the benchmark never reads the user's real stores.
for (const key of ["CODEX_HOME", "PI_CODING_AGENT_SESSION_DIR", "AMP_THREADS_DIR", "GROK_HOME"]) {
  process.env[key] = join(root, key.toLowerCase());
}
process.env.CLAUDE_CONFIG_DIR = claude;

require(join(process.cwd(), "electron", "ts-register"));
const { searchPortableSessions } = require(join(process.cwd(), "electron", "backend", "portable-sessions.ts"));

// Warm up the module and the OS page cache.
await searchPortableSessions("needle");
const samples = [];
for (let i = 0; i < 5; i++) {
  const start = performance.now();
  const hits = await searchPortableSessions("needle");
  samples.push(performance.now() - start);
  if (i === 0) console.log(`hits: ${hits.length}`);
}
samples.sort((a, b) => a - b);
const median = samples[Math.floor(samples.length / 2)];
console.log(`files: ${FILES} × ${BYTES} bytes`);
console.log(`median: ${median.toFixed(1)} ms  (samples: ${samples.map((s) => s.toFixed(1)).join(", ")})`);
console.log(`root: ${root}`);
