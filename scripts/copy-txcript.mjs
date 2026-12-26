// Copy the cargo cdylib into a Node-loadable .node file for this platform.
// Prebuilds live in native/txcript/ and are gitignored; CI builds the right
// one per runner, exactly like node-pty and the Prisma engine.
//
// Cross-platform by construction: only node:fs/node:path are used, and the
// output name MUST match electron/backend/txcript.ts's addonName() so the
// loader finds it. Keep the two in sync when adding an architecture.
//
// Usage:
//   node scripts/copy-txcript.mjs [targetTriple] [arch]
// targetTriple — a cargo --target triple. When given, the cdylib is read from
//   target/<triple>/release/ instead of target/release/. This lets CI cross-build
//   the mac addon as x86_64-apple-darwin (the installer is --mac --x64 even
//   though macos-latest runners are arm64).
// arch — overrides the arch used in the output name (x64/arm64). When omitted it
//   is derived from targetTriple, then falls back to process.arch.

import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const crate = join(root, "native", "txcript");

/** The cargo cdylib on each host OS (cdylib suffix varies by toolchain). */
const platformSources = {
  linux: "libtxcript.so",
  darwin: "libtxcript.dylib",
  win32: "txcript.dll",
};

/** Mirrors addonName() in electron/backend/txcript.ts exactly. */
function addonName(platform, arch) {
  if (platform === "win32") return "txcript.win32-x64-msvc.node"; // loader hardcodes x64
  if (platform === "darwin") return `txcript.darwin-${arch}.node`;
  return `txcript.linux-${arch}-gnu.node`;
}

/** x86_64-apple-darwin → x64, aarch64-apple-darwin → arm64. */
function archFromTriple(triple) {
  if (/^x86_64/.test(triple)) return "x64";
  if (/^(aarch64|arm64)/.test(triple)) return "arm64";
  return null;
}

const targetTriple = process.argv[2] || "";
const archOverride = process.argv[3] || "";
const releaseDir = join(crate, "target", ...(targetTriple ? [targetTriple] : []), "release");

const sourceName = platformSources[process.platform];
if (!sourceName) {
  console.error(`[txcript] unsupported platform ${process.platform} — supported: ${Object.keys(platformSources).join(", ")}`);
  process.exit(1);
}

const source = join(releaseDir, sourceName);
if (!existsSync(source)) {
  console.error(
    `[txcript] missing ${source} — run cargo build --release${targetTriple ? ` --target ${targetTriple}` : ""} first`,
  );
  process.exit(1);
}

const arch = archOverride || (targetTriple ? archFromTriple(targetTriple) : null) || process.arch;
const dest = join(crate, addonName(process.platform, arch));
mkdirSync(dirname(dest), { recursive: true });
copyFileSync(source, dest);
console.log(`[txcript] ready ${dest} (${statSync(dest).size} bytes)`);
