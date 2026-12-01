<p align="center">
  <img src="../assets/autumn_banner.png" alt="Autumn — a spatial desktop for AI coding agents" />
</p>

```
         _    _ _______ _    _ __  __ _   _ 
    /\  | |  | |__   __| |  | |  \/  | \ | |
   /  \ | |  | |  | |  | |  | | \  / |  \| |
  / /\ \| |  | |  | |  | |  | | |\/| | . ` |
 / ____ \ |__| |  | |  | |__| | |  | | |\  |
/_/    \_\____/   |_|   \____/|_|  |_|_| \_|
```

# Project report — Autumn

**Autumn is a local-first spatial desktop for AI coding agents.** You speak to
the Commander, it spawns the agents you already have installed, you wire them
on a canvas, and they coordinate through a bus. Everything runs on your
machine.

---

## 1. The state, in one picture

```
                          ┌─────────────────────────┐
                          │   AUTUMN  v1.0.0        │
                          │   released  ✓           │
                          └───────────┬─────────────┘
                                      │
        ┌─────────────────────────────┼─────────────────────────────┐
        │                             │                             │
   ┌────▼─────┐                  ┌────▼─────┐                  ┌────▼─────┐
   │ RENDERER │                  │ BACKEND  │                  │  LOCAL   │
   │          │   one facade     │          │    one registry  │          │
   │ Next.js  ├─────────────────►│ Electron ├─────────────────►│ SQLite   │
   │ React    │  autumn:invoke   │  main    │  handler+envelope│ the CLIs │
   └──────────┘                  └────┬─────┘                  │ the bus  │
                                      │                        │ userData │
                          ┌───────────┴───────────┐            └──────────┘
                          │                       │
                   ┌──────▼──────┐         ┌──────▼──────┐
                   │ THE BRIDGE  │         │ THE CORE    │
                   │ 68 ns       │         │ 21 groups   │
                   │ 504 methods │         │ 129 methods │
                   └─────────────┘         └──────┬──────┘
                                                 │
                                        ┌────────▼────────┐
                                        │  cli · relay ·  │
                                        │ local-client ·  │
                                        │ capability      │
                                        └─────────────────┘
```

Everything the renderer calls goes through **one** facade. A guard test fails
the build if a network client ever appears in the renderer's source.

```mermaid
flowchart TD
    R[Renderer<br/>window.autumn.*] -->|autumn:invoke| P[Preload facade]
    P --> F[IPC facade] --> G[Registry<br/>principal → schema → handler → envelope]
    G --> B[Backend modules<br/>one per subsystem]
    G --> C[Core protocol<br/>129 methods / 21 groups]
    B --> D[(SQLite)]
    B --> E[Agent CLIs]
    B --> H[userData<br/>sidecars · models · index]
    C --> S[Core server<br/>127.0.0.1 + token]
    S --> CLI[autumn CLI]
```

---

## 2. The numbers

```
  the contract             ████████████████████  504 / 504 bridge methods
  the core protocol        ████████████████████  129 / 129 core methods
  the namespaces           ████████████████████  68 / 68
  the test suite           ███████████████████░  628 pass / 1 skipped
  the type check           ████████████████████  electron/ + src/ clean
  the installers           ████████████████████  Windows · macOS · Linux ✓
  the release              ████████████████████  v1.0.0 published ✓
  the hosted tier          ░░░░░░░░░░░░░░░░░░░  held (answers honestly)
```

| | |
|---:|---|
| 504 / 504 | bridge methods implemented |
| 129 / 129 | core methods implemented |
| 68 | bridge namespaces |
| 21 | core groups |
| 629 | tests (628 pass, 1 skipped) |
| 3 | installers on the release |
| ~200 MB | the size of each installer |
| 0 | fake capabilities |

---

## 3. The waves

```
  W0 ─── the skeleton ────────────────────────────────────────────── ✓
  │    the facade, the registry, the envelope, the inspector
  │
  W1 ─── the core loop ───────────────────────────────────────────── ✓
  │    the canvas, the bus, the files, git, the terminal, the tasks
  │
  W2 ─── the platform layer ──────────────────────────────────────── ✓
  │    settings, auth, the backends, the browser, the video, the voice
  │
  W3 ─── the v1.0.56 subsystems ──────────────────────────────────── ✓
  │    storage · memory · autopilot · finder · sessions · voice v2
  │
  W4 ─── the core protocol ───────────────────────────────────────── ✓
  │    129 methods, the principal matrix, the server, the CLI
  │
  W5 ─── the surfaces ────────────────────────────────────────────── next
  │    the UI for what is already built
  │
  W6 ─── the golden paths ────────────────────────────────────────── planned
  │    Playwright-Electron, the crash and the recovery paths
  │
  W7 ─── the release ─────────────────────────────────────────────── in progress
       the signed installers, the update round trip
```

```mermaid
timeline
    title The waves
    W0 : the facade : the registry : the inspector
    W1 : the canvas : the bus : files and git : the terminal
    W2 : the platform layer : the browser : the video
    W3 : the storage sidecar : memory over MCP : the agent team
       : the whole-machine finder : the session library : the voice pack
    W4 : the core protocol : the principal matrix : the server : the CLI
    W5 : the finder panel : the projects : the storage : the memory
       : the team : the sessions : the voice : the accounts
    W6 : the end-to-end paths : the recovery
    W7 : signing : the update round trip
```

---

## 4. What each subsystem does

```
  ┌────────────────────────────────────────────────────────────────────┐
  │                         THE CANVAS                                │
  │   nodes on a board: agents · terminals · documents · screens      │
  └───────────────────────────┬────────────────────────────────────────┘
                              │
  ┌───────────────────────────▼────────────────────────────────────────┐
  │                           THE BUS                                 │
  │   message_peer · tasks · consent · delivery · the agents' inbox   │
  └───┬───────────┬───────────┬───────────┬───────────┬────────────────┘
      │           │           │           │           │
  ┌───▼────┐ ┌────▼────┐ ┌────▼────┐ ┌────▼────┐ ┌────▼────┐
  │STORAGE │ │ MEMORY  │ │AUTOPILOT│ │ FINDER  │ │ SESSION │
  │        │ │         │ │         │ │         │ │ LIBRARY │
  │ rclone │ │ MCP +   │ │ one     │ │ the     │ │ the     │
  │ sidecar│ │ grants  │ │ process │ │ whole   │ │ other   │
  │ on     │ │ recall  │ │ per     │ │ machine │ │ agents' │
  │ demand │ │ ≠ write │ │ member  │ │ search  │ │ logs    │
  └────────┘ └─────────┘ └─────────┘ └─────────┘ └─────────┘
      │
  ┌───▼────────────────────────────────────────────────────────────────┐
  │                           VOICE                                   │
  │   Parakeet TDT 0.6B, downloaded AFTER the install, sha256-checked  │
  │   ~600 MB in <userData>/voice-models/ — the installer stays small  │
  └────────────────────────────────────────────────────────────────────┘
```

| Subsystem | The one thing it does |
|---|---|
| **Canvas** | A spatial board: agents, terminals, documents and screens live as nodes. |
| **Bus** | The agents talk to each other, to the tasks and to you. |
| **Storage** | Cloud drives through a hash-verified rclone sidecar, downloaded on demand. |
| **Memory** | Team memory over MCP: a *recall* grant cannot write; every write is confirmed. |
| **Autopilot** | A team under one node: one real agent process per member, each in its own terminal. |
| **Finder** | The whole machine: names **and** contents, plus the file operations. |
| **Sessions** | The sessions your *other* agents wrote — discovered, indexed, searched, importable. |
| **Voice** | On-device speech: the model is fetched after the install and fully offline. |
| **Core** | The second method set: the CLI, the relay, the local clients and the capability tokens. |

---

## 5. The two rules

```
  ┌───────────────────────────────────────────────────────────────────┐
  │  1. IF A CAPABILITY IS NOT PRESENT, SAY SO. NEVER FAKE IT.        │
  │                                                                  │
  │     a drive not connected  →  { supported: false, reason }        │
  │     a model not downloaded →  "absent"                            │
  │     a missing CLI          →  "needs-setup: <which CLI>"          │
  │     the hosted tier        →  { code: "not-implemented" }         │
  └───────────────────────────────────────────────────────────────────┘

  ┌───────────────────────────────────────────────────────────────────┐
  │  2. BIG BINARIES ARE NEVER IN THE INSTALLER.                      │
  │                                                                  │
  │     installer          ~200 MB   the app                          │
  │     rclone sidecar     ~ 25 MB   on demand, sha256-verified        │
  │     Parakeet model     ~600 MB   on demand, sha256-verified        │
  │     speech runtime     ~ 30 MB   optional                          │
  └───────────────────────────────────────────────────────────────────┘
```

---

## 6. The release

```
                    ┌────────────────────────────────┐
                    │   GitHub release  v1.0.0       │
                    │   github.com/adiisinghh/autumn │
                    │            /releases/latest    │
                    └───────────────┬────────────────┘
                                    │
         ┌──────────────────────────┼──────────────────────────┐
         │                          │                          │
   ┌─────▼──────┐            ┌──────▼──────┐            ┌──────▼──────┐
   │  WINDOWS   │            │   macOS     │            │   LINUX     │
   │            │            │             │            │             │
   │ .exe 208MB │            │ x64  251 MB │            │ AppImage    │
   │ NSIS wizard│            │ arm64 248MB │            │    201 MB   │
   │            │            │  .dmg       │            │             │
   └────────────┘            └─────────────┘            └─────────────┘
                                    │
                    ┌───────────────▼────────────────┐
                    │ latest.yml · latest-mac.yml    │
                    │ latest-linux.yml · .blockmap   │
                    │  → the app updates itself      │
                    └────────────────────────────────┘
```

Tag `v1.0.0` → the CI checks → builds one installer per OS → publishes them
with the update metadata. The README's **Download** section points there.

The installers are **unsigned** today — the OS warns the first time. Signing
is Wave 7.

---

## 7. How the work lands

```
     branch  ──►  commit  ──►  pull request  ──►  CI  ──►  merge  ──►  main
        │                          │              │
        │                          │              └─ check: types + tests + packaging
        │                          │                 build: Windows / macOS / Linux
        │                          └─ reviewed, titled, described
        └─ never push to main directly
```

`main` is never pushed to directly. Every change goes through a branch and a
pull request; the CI gates the merge.

---

## 8. The next waves

```
  ┌───────────────────────────────────────────────────────────────────┐
  │ W5 — THE SURFACES                                                 │
  │ the backend is finished; the app shows only a fraction of it      │
  │                                                                   │
  │ finder · projects · storage · memory · team · sessions · voice    │
  │ · accounts — each a store action + a panel, through the facade     │
  └───────────────────────────────────────────────────────────────────┘

  ┌───────────────────────────────────────────────────────────────────┐
  │ W6 — THE GOLDEN PATHS                                             │
  │ nothing proves the app works end to end yet                       │
  │                                                                   │
  │ boot · canvas loop · agent run · file edit · git · finder          │
  │ · voice pack · team · restart — Playwright-Electron, one per OS    │
  └───────────────────────────────────────────────────────────────────┘

  ┌───────────────────────────────────────────────────────────────────┐
  │ W7 — THE RELEASE                                                  │
  │ the installers are unsigned and the update path is untested        │
  │                                                                   │
  │ macOS notarization · Windows code signing · the update round trip  │
  │ · the release notes                                                │
  └───────────────────────────────────────────────────────────────────┘
```

The full detail is in [the roadmap](./roadmap.md).

---

## 9. The author

**Aditya** — <adi.singh1426@gmail.com> · [@adii.singh_](https://instagram.com/adii.singh_)

[MIT](LICENSE).
