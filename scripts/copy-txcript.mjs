// Copy the cargo cdylib into a Node-loadable .node file for this platform.
// Prebuilds live in native/txcript/ and are gitignored; CI builds the right
// one per runner, exactly like node-pty and the Prisma engine.

import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const crate = join(root, "native", "txcript");
const target = join(crate, "target", "release");

const sources = {
  linux: "libtxcript.so",
  darwin: "libtxcript.dylib",
  win32: "txcript.dll",
};
const source = join(target, sources[process.platform] ?? "");
if (!existsSync(source)) {
  console.error(`[txcript] missing ${source} — run cargo build --release first`);
  process.exit(1);
}

const suffix = process.platform === "win32" ? "win32-x64-msvc" : process.platform === "darwin" ? `darwin-${process.arch}` : `linux-${process.arch}-gnu`;
const dest = join(crate, `txcript.${suffix}.node`);
mkdirSync(dirname(dest), { recursive: true });
copyFileSync(source, dest);
console.log(`[txcript] ready ${dest}`);
