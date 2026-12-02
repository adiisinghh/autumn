"use strict";
// Wave-5: the finder talks to the backend through the facade and nowhere
// else. These tests run the REAL bridge module headless with a fake
// window.autumn — the same object the preload builds from the manifest.
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
require("../ts-register");
const manifest = require("../ipc/manifest.json");

const { api, call, BridgeError } = require("../../src/lib/autumn/bridge.ts");

/** A fake facade: every call is recorded and answers an envelope. */
function installFacade(overrides = {}) {
  const calls = [];
  const member = (id) => (params) => {
    calls.push({ id, params });
    return Promise.resolve({ ok: true, result: { id, params } });
  };
  const autumn = {
    fs: {
      places: member("fs.places"),
      browse: member("fs.browse"),
      search: member("fs.search"),
      preview: member("fs.preview"),
      open: member("fs.open"),
      reveal: member("fs.reveal"),
      rename: member("fs.rename"),
      move: member("fs.move"),
      copyInto: member("fs.copyInto"),
      trash: member("fs.trash"),
      mkdir: member("fs.mkdir"),
    },
    ...overrides,
  };
  global.window = { autumn };
  return calls;
}

beforeEach(() => {
  delete global.window;
});

test("the finder's facade methods exist in the contract", () => {
  for (const method of [
    "places", "browse", "preview", "search", "reveal", "open",
    "rename", "move", "copyInto", "trash", "mkdir",
  ]) {
    assert.ok(manifest.bridge.namespaces.fs.includes(method), `fs.${method} in the contract`);
  }
});

test("api.fs.search really goes through the facade", async () => {
  const calls = installFacade();
  const result = await api.fs.search({ path: "/home/me", query: "parakeet" });
  assert.equal(result.id, "fs.search");
  assert.deepEqual(calls, [
    { id: "fs.search", params: { path: "/home/me", query: "parakeet" } },
  ]);
});

test("every finder operation is callable through the facade", async () => {
  const calls = installFacade();
  await api.fs.places();
  await api.fs.browse({ path: "/home/me" });
  await api.fs.preview({ path: "/home/me/a.png" });
  await api.fs.open({ path: "/home/me/a.png" });
  await api.fs.reveal({ path: "/home/me/a.png" });
  await api.fs.rename({ path: "/home/me/a.txt", newName: "b.txt" });
  await api.fs.move({ paths: ["/home/me/a.txt"], destDir: "/home/me/sub" });
  await api.fs.copyInto({ paths: ["/home/me/a.txt"], destDir: "/home/me/sub" });
  await api.fs.trash({ paths: ["/home/me/a.txt"] });
  await api.fs.mkdir({ parentDir: "/home/me", name: "new" });
  assert.deepEqual(
    calls.map((c) => c.id),
    [
      "fs.places", "fs.browse", "fs.preview", "fs.open", "fs.reveal",
      "fs.rename", "fs.move", "fs.copyInto", "fs.trash", "fs.mkdir",
    ],
  );
});

test("the envelope is unwrapped, and a failure throws the bridge error", async () => {
  installFacade({
    fs: {
      search: () => Promise.resolve({ ok: true, result: [{ path: "/a", name: "a", isDirectory: false }] }),
      open: () => Promise.resolve({ ok: false, error: { code: "handler-error", message: "no file" } }),
    },
  });
  const hits = await api.fs.search({ path: "/", query: "a" });
  assert.equal(hits.length, 1);
  await assert.rejects(() => api.fs.open({ path: "/nope" }), (e) => {
    assert.ok(e instanceof BridgeError);
    assert.equal(e.code, "handler-error");
    assert.equal(e.message, "no file");
    return true;
  });
});

test("without a bridge the finder fails loudly — it never falls back to HTTP", async () => {
  delete global.window;
  await assert.rejects(() => call("fs.search", { path: "/", query: "x" }), (e) => {
    assert.equal(e.code, "no-bridge");
    assert.match(e.message, /window\.autumn/);
    return true;
  });
});

// ---------------------------------------------------------------------------
// the Studio surfaces (Wave 5): every subsystem goes through the facade too
// ---------------------------------------------------------------------------

test("every Studio subsystem is callable through the facade", async () => {
  const calls = [];
  const member = (id) => (params) => {
    calls.push({ id, params });
    return Promise.resolve({ ok: true, result: {} });
  };
  global.window = {
    autumn: {
      projects: {
        recents: member("projects.recents"), open: member("projects.open"),
        create: member("projects.create"), clone: member("projects.clone"),
        scanRoutes: member("projects.scanRoutes"), forgetRecent: member("projects.forgetRecent"),
      },
      storage: {
        ensure: member("storage.ensure"), remotes: member("storage.remotes"),
        connect: member("storage.connect"), disconnect: member("storage.disconnect"),
        list: member("storage.list"), importToLibrary: member("storage.importToLibrary"),
      },
      supermemory: {
        status: member("supermemory.status"), connectApiKey: member("supermemory.connectApiKey"),
        signOut: member("supermemory.signOut"), selectSpace: member("supermemory.selectSpace"),
        grant: member("supermemory.grant"), revoke: member("supermemory.revoke"),
      },
      autopilot: {
        snapshot: member("autopilot.snapshot"), start: member("autopilot.start"),
        stop: member("autopilot.stop"), retryMember: member("autopilot.retryMember"),
        stopMember: member("autopilot.stopMember"), releaseTerminal: member("autopilot.releaseTerminal"),
        onChanged: () => () => {},
      },
      sessions: {
        library: member("sessions.library"), list: member("sessions.list"),
        search: member("sessions.search"), importLibrary: member("sessions.importLibrary"),
        read: member("sessions.read"), importSession: member("sessions.importSession"),
        importedList: member("sessions.importedList"),
      },
      voice: {
        voicePack: member("voice.voicePack"), parakeet: member("voice.parakeet"),
        onPackProgress: () => () => {},
      },
    },
  };
  await api.projects.recents();
  await api.projects.open({ path: "/p" });
  await api.projects.create({ name: "n" });
  await api.projects.clone({ url: "u" });
  await api.projects.scanRoutes({ path: "/p" });
  await api.projects.forget({ path: "/p" });
  await api.storage.ensure();
  await api.storage.remotes();
  await api.storage.connect({ remote: "x", type: "drive" });
  await api.storage.disconnect({ remote: "x" });
  await api.storage.list({ remote: "x", path: "y" });
  await api.storage.importToLibrary({ remote: "x", path: "y", targetDir: "/t" });
  await api.memory.status();
  await api.memory.connectApiKey({ apiKey: "sm_1234567890" });
  await api.memory.signOut();
  await api.memory.selectSpace({ containerTag: "team" });
  await api.memory.grant({ canvasId: "c", nodeId: "n", intentId: "i", access: "recall" });
  await api.memory.revoke({ canvasId: "c", nodeId: "n" });
  await api.autopilot.snapshot();
  await api.autopilot.start({});
  await api.autopilot.stop({ operationId: "o" });
  await api.autopilot.retryMember({ operationId: "o", nodeId: "n" });
  await api.autopilot.stopMember({ operationId: "o", nodeId: "n" });
  await api.autopilot.releaseTerminal({ operationId: "o", nodeId: "n" });
  await api.sessions.library();
  await api.sessions.list();
  await api.sessions.search({ pattern: "x" });
  await api.sessions.importLibrary();
  await api.sessions.read({ sessionId: "s" });
  await api.sessions.importSession({ canvasId: "c", externalId: "e" });
  await api.voicePack.status();
  await api.voicePack.prepare();
  await api.voicePack.retry();
  await api.voicePack.delete();
  await api.voicePack.parakeet();

  assert.equal(calls.length, 35, "every Studio action went through the facade");
  for (const c of calls) {
    assert.ok(
      manifest.bridge.namespaces[c.id.split(".")[0]]?.includes(c.id.split(".")[1]),
      `${c.id} is in the contract`,
    );
  }
});
