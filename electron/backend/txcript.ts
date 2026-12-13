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
