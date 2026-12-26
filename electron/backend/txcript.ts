// autumn — optional native txcript addon loader.
//
// The addon is a speed-only optimisation. Every caller must keep working when
// it is absent (web dev, an unpackaged build that did not run `txcript:build`,
// or a platform with no prebuild). No HTTP, no invented results.

import { existsSync } from "node:fs";
import { join } from "node:path";

export interface NativeTxcript {
  searchTranscriptLines(text: string, pattern: string): string[];
  /** JSON in: {pattern, files:[{key,path}]}; JSON out: [{key,hits}]. */
  searchTranscriptFiles(input: string): string;
  /** JSON in: roots + known ids; JSON out: the discovered sessions. */
  discover(rootsJson: string, knownIdsJson: string): string;
}

export interface RootPaths {
  claudeRoot: string;
  codexRoot: string;
  piRoot: string;
  ampRoot: string;
  grokRoot: string;
}

export interface NativeDiscoveredSession {
  harness: string;
  sessionId: string;
  cwd: string | null;
  cwdExists: boolean;
  lastActive: number;
  sizeBytes: number;
  title: string;
  tracked: boolean;
  file?: string;
}

export interface NativeSearchSpec {
  key: string;
  path: string;
}

export interface NativeSearchResult {
  key: string;
  hits: string[];
}

let cached: NativeTxcript | null | undefined;

const NATIVE_HARNESSES = new Set(["claude_code", "codex", "pi", "amp", "grok"]);

/**
 * Validate one native discovery row before it reaches the public wrapper.
 * A single malformed row makes the whole native result unusable — the wrapper
 * falls back to the TS reference instead of surfacing half-baked data.
 */
export function isNativeDiscoveredSession(value: unknown): value is NativeDiscoveredSession {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.harness === "string" &&
    NATIVE_HARNESSES.has(row.harness) &&
    typeof row.sessionId === "string" &&
    (row.cwd === null || typeof row.cwd === "string") &&
    typeof row.cwdExists === "boolean" &&
    typeof row.lastActive === "number" &&
    typeof row.sizeBytes === "number" &&
    typeof row.title === "string" &&
    typeof row.tracked === "boolean" &&
    (row.file === undefined || typeof row.file === "string")
  );
}

function addonName(): string {
  if (process.platform === "win32") return "txcript.win32-x64-msvc.node";
  if (process.platform === "darwin") return `txcript.darwin-${process.arch}.node`;
  return `txcript.linux-${process.arch}-gnu.node`;
}

/** Load once, or return null when the optional addon is not installed. */
export function loadTxcript(): NativeTxcript | null {
  if (cached !== undefined) return cached;
  if (process.env.AUTUMN_DISABLE_TXCRIPT === "1") {
    cached = null;
    return cached;
  }
  const file = join(__dirname, "..", "..", "native", "txcript", addonName());
  if (!existsSync(file)) {
    cached = null;
    return cached;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = require(file) as NativeTxcript;
  } catch {
    cached = null;
  }
  return cached;
}

/** Discover portable sessions through the addon; null means use the TS path. */
export function nativeDiscover(
  native: NativeTxcript,
  roots: RootPaths,
  knownIds: Set<string>,
): NativeDiscoveredSession[] | null {
  try {
    const raw = native.discover(JSON.stringify(roots), JSON.stringify([...knownIds]));
    const parsed: unknown = JSON.parse(raw);
    // Never let a malformed row escape into the wrapper's `.map` (which would
    // throw on a null/non-object entry). One bad row poisons the whole result.
    if (!Array.isArray(parsed) || !parsed.every(isNativeDiscoveredSession)) return null;
    return parsed as NativeDiscoveredSession[];
  } catch {
    return null;
  }
}

/** Whether a pattern can use the native ASCII matcher (TS keeps Unicode). */
export const isAsciiPattern = (pattern: string): boolean => /^[\x00-\x7F]*$/.test(pattern);

/** Search many transcript files through the addon; returns keyed hits. */
export function nativeSearchFiles(
  native: NativeTxcript,
  pattern: string,
  files: NativeSearchSpec[],
): NativeSearchResult[] {
  if (files.length === 0) return [];
  try {
    const raw = native.searchTranscriptFiles(JSON.stringify({ pattern, files }));
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as NativeSearchResult[]) : [];
  } catch {
    return [];
  }
}
